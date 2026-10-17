import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { CandidateCleanup, candidateCleanupPolicy } from '../apps/server/src/self-change/cleanup.ts';
import { cleanupGit, cleanupGitFor } from '../apps/server/src/self-change/cleanup-worktree.ts';
import { removeOrphanedWorktree } from '../apps/server/src/self-change/cleanup-orphan.ts';
import { EngineState } from '../apps/server/src/self-change/engine-state.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada cleanup ')), repository = join(directory, 'repo'), data = join(directory, 'data');
  await mkdir(repository); await cleanupGit(repository, ['init']);
  await writeFile(join(repository, 'source.txt'), 'Committed source');
  await writeFile(join(repository, '.gitignore'), 'node_modules/\ndist/\nrelease/\nprivate/\n');
  await cleanupGit(repository, ['add', '.']); await cleanupGit(repository, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'Initial fixture']);
  const baseline = (await cleanupGit(repository, ['rev-parse', 'HEAD'])).trim(), id = randomUUID(), taskId = randomUUID();
  const metadata = join(data, 'self-changes', id), workspace = join(data, 'workspaces', taskId, 'changes', id);
  await mkdir(metadata, { recursive: true }); await mkdir(workspace, { recursive: true });
  await writeFile(join(metadata, 'proposal.json'), JSON.stringify({ version: 1, id, taskId, createdAt: new Date(Date.now() - 3 * candidateCleanupPolicy.completedAgeMs).toISOString(), workspace, repository, baselineCommit: baseline }));
  await writeFile(join(metadata, 'evaluator.mjs'), '// Retained evaluator');
  await cleanupGit(repository, ['worktree', 'add', '--detach', join(workspace, 'baseline'), baseline]);
  await cleanupGit(repository, ['worktree', 'add', '-b', `ada/change-${id}`, join(workspace, 'candidate'), baseline]);
  const task = { id: taskId, status: 'completed' as const, intent: 'run' as const, updatedAt: new Date(Date.now() - 3 * candidateCleanupPolicy.completedAgeMs).toISOString(), generation: null };
  return { directory, repository, data, metadata, workspace, id, task, cleanup: new CandidateCleanup(data),
    async addCandidate(createdAt: string) {
      const extraId = randomUUID(), extraWorkspace = join(data, 'workspaces', taskId, 'changes', extraId), extraMetadata = join(data, 'self-changes', extraId);
      await mkdir(extraWorkspace, { recursive: true }); await mkdir(extraMetadata, { recursive: true });
      await writeFile(join(extraMetadata, 'proposal.json'), JSON.stringify({ version: 1, id: extraId, taskId, createdAt, workspace: extraWorkspace, repository, baselineCommit: baseline }));
      await cleanupGit(repository, ['worktree', 'add', '--detach', join(extraWorkspace, 'baseline'), baseline]);
      await cleanupGit(repository, ['worktree', 'add', '-b', `ada/change-${extraId}`, join(extraWorkspace, 'candidate'), baseline]);
      return { id: extraId, workspace: extraWorkspace };
    },
    async registered() { return (await cleanupGit(repository, ['worktree', 'list', '--porcelain'])).replaceAll('/', sep); },
    async close() { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada cleanup ')); await rm(directory, { recursive: true, force: true }); } };
}

test('a task without change candidates does not wait for unrelated cleanup', async () => {
  const f = await fixture();
  let entered!: () => void, release!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const background = f.cleanup.run([f.task], async () => { entered(); await gate; return false; });
  let foreground: Promise<unknown> | undefined;
  try {
    await started;
    const taskId = randomUUID(), generation = randomUUID();
    let finished = false;
    foreground = f.cleanup.run([{ id: taskId, status: 'running', intent: 'run', revision: 1, generation, updatedAt: new Date().toISOString() }],
      async () => false, { taskId, generation, revision: 1 }).then(() => { finished = true; });
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(finished, true, 'Ordinary computer-use work must not queue behind unrelated candidate cleanup.');
  } finally { release(); await background; await foreground; await f.close(); }
});

async function retainedHandoff(f: Awaited<ReturnType<typeof fixture>>) {
  const releaseId = randomUUID(), releaseRoot = join(f.data, 'engine-releases', releaseId);
  await mkdir(releaseRoot, { recursive: true });
  const manifest = JSON.stringify({ id: releaseId, proposalId: f.id, sourceCommit: 'a'.repeat(40) });
  await writeFile(join(releaseRoot, 'release.json'), manifest);
  const reference = { id: releaseId, hash: createHash('sha256').update(manifest).digest('hex') }, id = randomUUID(), engine = new EngineState(f.data);
  const value = { version: 1, request: { id, taskId: f.task.id, createdAt: new Date().toISOString(), target: reference, expected: null, mode: 'adopt', reason: 'Fixture handoff.' },
    checkpointId: randomUUID(), installed: { node: join(f.directory, 'node.exe'), server: join(f.directory, 'server'), desktop: join(f.directory, 'desktop') }, module: null, phase: 'starting' };
  const path = engine.path(id, 'state.json'); await engine.write(path, value, true);
  return { path, value };
}

test('missing primary engine handoff retains source protected by verified recovery state', async () => {
  const f = await fixture();
  try {
    const handoff = await retainedHandoff(f); await rm(handoff.path);
    assert.deepEqual((await f.cleanup.run([f.task], async () => true)).skipped, [f.id]);
    assert.ok((await f.registered()).includes(join(f.workspace, 'candidate')));
  } finally { await f.close(); }
});

for (const damaged of ['recovery', 'primary'] as const) test(`invalid ${damaged} engine handoff blocks cleanup`, async () => {
  const f = await fixture();
  try {
    const handoff = await retainedHandoff(f);
    if (damaged === 'recovery') { await rm(handoff.path); await writeFile(`${handoff.path}.recovery`, JSON.stringify({ value: handoff.value, hash: '0'.repeat(64) })); }
    else await writeFile(handoff.path, '{broken');
    const result = await f.cleanup.run([f.task], async () => true);
    assert.deepEqual(result.removed, []); assert.equal(result.errors.length, 1);
    assert.ok((await f.registered()).includes(join(f.workspace, 'candidate')));
  } finally { await f.close(); }
});

test('terminal primary engine handoff does not retain obsolete unfinished recovery state', async () => {
  const f = await fixture();
  try {
    const handoff = await retainedHandoff(f); await writeFile(handoff.path, JSON.stringify({ ...handoff.value, phase: 'committed' }));
    assert.deepEqual((await f.cleanup.run([f.task], async () => true)).removed, [f.id]);
  } finally { await f.close(); }
});

test('completed clean worktrees and known build caches are removed through Git, preserving records and commits', async () => {
  const f = await fixture();
  try {
    await mkdir(join(f.workspace, 'candidate', 'node_modules')); await writeFile(join(f.workspace, 'candidate', 'node_modules', 'cache.txt'), 'Disposable');
    const result = await f.cleanup.run([f.task], async () => true);
    assert.deepEqual(result, { removed: [f.id], skipped: [], errors: [] });
    assert.ok(!(await f.registered()).includes(f.workspace));
    assert.equal(await readFile(join(f.metadata, 'evaluator.mjs'), 'utf8'), '// Retained evaluator');
    assert.ok((await readdir(f.metadata)).includes('workspace-cleaned.json'));
    assert.ok((await cleanupGit(f.repository, ['show-ref', '--verify', `refs/heads/ada/change-${f.id}`])).trim());
    assert.deepEqual((await f.cleanup.run([f.task], async () => true)).removed, []);
  } finally { await f.close(); }
});

test('superseded clean workspaces of dormant nonterminal tasks retain only the newest candidate', async () => {
  const f = await fixture();
  try {
    const prior = await f.addCandidate(new Date(Date.now() - 30 * 60 * 1000).toISOString());
    const latest = await f.addCandidate(new Date().toISOString());
    const result = await f.cleanup.run([{ ...f.task, status: 'waiting' }], async () => true);
    assert.deepEqual(result.removed.slice().sort(), [f.id, prior.id].sort());
    assert.ok(!(await f.registered()).includes(prior.workspace)); assert.ok((await f.registered()).includes(latest.workspace));
  } finally { await f.close(); }
});

test('the owning worker prunes superseded caches between model calls even after idle maintenance skipped its generation', async () => {
  const f = await fixture();
  try {
    const latest = await f.addCandidate(new Date().toISOString()), generation = randomUUID();
    const task = { ...f.task, status: 'running' as const, generation, revision: 12 };
    await writeFile(join(f.workspace, 'candidate', 'source.txt'), 'Keep this draft');
    await mkdir(join(f.workspace, 'candidate', 'node_modules'));
    await writeFile(join(f.workspace, 'candidate', 'node_modules', 'cache.txt'), 'Disposable');
    assert.deepEqual((await f.cleanup.run([task], async () => true)).removed, []);
    const result = await f.cleanup.run([task], async () => true, { taskId: task.id, generation, revision: 12 });
    assert.ok(result.pruned?.some(item => item.id === f.id));
    assert.equal(await readFile(join(f.workspace, 'candidate', 'source.txt'), 'utf8'), 'Keep this draft');
    assert.equal((await readdir(join(f.workspace, 'candidate'))).includes('node_modules'), false);
    assert.ok((await f.registered()).includes(latest.workspace));
  } finally { await f.close(); }
});

for (const mismatch of ['revision', 'generation'] as const) test(`a stale owned cleanup ${mismatch} cannot remove active work`, async () => {
  const f = await fixture();
  try {
    await f.addCandidate(new Date().toISOString());
    const generation = randomUUID(), task = { ...f.task, status: 'running' as const, generation, revision: 12 };
    const owned = { taskId: task.id, generation: mismatch === 'generation' ? randomUUID() : generation, revision: mismatch === 'revision' ? 11 : 12 };
    assert.deepEqual((await f.cleanup.run([task], async () => true, owned)).removed, []);
    assert.ok((await f.registered()).includes(f.workspace));
  } finally { await f.close(); }
});

test('low disk pressure shortens settled terminal retention without deleting fresh work', async () => {
  const f = await fixture();
  try {
    const task = { ...f.task, updatedAt: new Date(Date.now() - 60 * 1000).toISOString() };
    const normal = new CandidateCleanup(f.data, cleanupGit, () => Date.now(), async () => false);
    assert.deepEqual((await normal.run([task], async () => true)).removed, []);
    const pressure = new CandidateCleanup(f.data, cleanupGit, () => Date.now(), async () => true);
    assert.deepEqual((await pressure.run([task], async () => true)).removed, [f.id]);
  } finally { await f.close(); }
});

test('known generated caches are pruned while dirty completed source and unknown ignored drafts remain', async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.workspace, 'candidate', 'source.txt'), 'Uncommitted work');
    for (const name of ['node_modules', 'dist', 'private']) {
      await mkdir(join(f.workspace, 'candidate', name)); await writeFile(join(f.workspace, 'candidate', name, 'sentinel'), name);
    }
    const result = await f.cleanup.run([f.task], async () => true);
    assert.deepEqual(result.removed, []);
    assert.equal(await readFile(join(f.workspace, 'candidate', 'source.txt'), 'utf8'), 'Uncommitted work');
    assert.equal(await readFile(join(f.workspace, 'candidate', 'private', 'sentinel'), 'utf8'), 'private');
    assert.equal((await readdir(join(f.workspace, 'candidate'))).includes('node_modules'), false);
    assert.equal((await readdir(join(f.workspace, 'candidate'))).includes('dist'), false);
  } finally { await f.close(); }
});

for (const guard of ['tracked', 'linked', 'locked', 'evaluation'] as const) test(`cache pruning preserves ${guard} data`, async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.workspace, 'candidate', 'source.txt'), 'Retain source draft');
    const target = join(f.workspace, 'candidate', 'node_modules');
    if (guard === 'linked') {
      const external = join(f.directory, 'external'); await mkdir(external); await writeFile(join(external, 'sentinel'), 'External');
      await symlink(external, target, 'junction');
    } else { await mkdir(target); await writeFile(join(target, 'sentinel'), 'Retain'); }
    if (guard === 'tracked') await cleanupGit(join(f.workspace, 'candidate'), ['add', '--force', 'node_modules/sentinel']);
    if (guard === 'locked') await cleanupGit(f.repository, ['worktree', 'lock', join(f.workspace, 'candidate')]);
    if (guard === 'evaluation') await writeFile(join(f.metadata, `evaluation-${randomUUID()}.started`), '');
    await f.cleanup.run([f.task], async () => true);
    assert.equal(await readFile(join(target, 'sentinel'), 'utf8'), guard === 'linked' ? 'External' : 'Retain');
    assert.equal(await readFile(join(f.workspace, 'candidate', 'source.txt'), 'utf8'), 'Retain source draft');
  } finally { await f.close(); }
});

for (const guard of ['ignored', 'tracked', 'unignored'] as const) test(`nested generated toolchain cleanup respects ${guard} source and leaves evidence`, async () => {
  const f = await fixture();
  try {
    const root = join(f.workspace, 'candidate'), toolchain = join(root, 'artifacts', 'development', 'toolchain');
    await mkdir(toolchain, { recursive: true }); await writeFile(join(toolchain, 'node.exe'), 'Generated fixture binary');
    await writeFile(join(root, 'artifacts', 'evidence.json'), 'Keep observed evidence');
    if (guard !== 'unignored') {
      const path = join(root, '.gitignore'); await writeFile(path, (await readFile(path, 'utf8')) + 'artifacts/development/toolchain/\n');
    }
    if (guard === 'tracked') await cleanupGit(root, ['add', '--force', 'artifacts/development/toolchain/node.exe']);
    await f.cleanup.run([f.task], async () => true);
    assert.equal(await readFile(join(root, 'artifacts', 'evidence.json'), 'utf8'), 'Keep observed evidence');
    const retained = (await readdir(join(root, 'artifacts', 'development'))).includes('toolchain');
    assert.equal(retained, guard !== 'ignored');
  } finally { await f.close(); }
});

for (const draft of ['tracked', 'untracked', 'ignored', 'locked', 'evaluation', 'lease']) test(`unfinished ${draft} retains both worktrees`, async () => {
  const f = await fixture();
  try {
    if (draft === 'tracked') await writeFile(join(f.workspace, 'candidate', 'source.txt'), 'Uncommitted draft');
    if (draft === 'untracked') await writeFile(join(f.workspace, 'candidate', 'draft.txt'), 'Untracked draft');
    if (draft === 'ignored') { await mkdir(join(f.workspace, 'candidate', 'private')); await writeFile(join(f.workspace, 'candidate', 'private', 'draft.txt'), 'Ignored draft'); }
    if (draft === 'locked') await cleanupGit(f.repository, ['worktree', 'lock', join(f.workspace, 'candidate')]);
    if (draft === 'evaluation') await writeFile(join(f.metadata, `evaluation-${randomUUID()}.started`), '');
    const result = await f.cleanup.run([f.task], async () => draft !== 'lease');
    assert.deepEqual(result.removed, []); assert.deepEqual(result.skipped, [f.id]);
    const registrations = await f.registered(); assert.ok(registrations.includes(join(f.workspace, 'baseline'))); assert.ok(registrations.includes(join(f.workspace, 'candidate')));
  } finally { await f.close(); }
});

for (const status of ['completed', 'stopped'] as const) test(`active and previous sealed runtime source provenance protects ${status} worktrees`, async () => {
  const f = await fixture();
  try {
    const releaseId = randomUUID(), releaseRoot = join(f.data, 'runtime-releases', releaseId);
    await mkdir(releaseRoot, { recursive: true });
    const manifest = JSON.stringify({ id: releaseId, proposalId: f.id, sourceCommit: 'a'.repeat(40) });
    await writeFile(join(releaseRoot, 'release.json'), manifest);
    await writeFile(join(f.data, 'runtime-releases', 'active.json'), JSON.stringify({ current: null, previous: { id: releaseId, hash: createHash('sha256').update(manifest).digest('hex') } }));
    assert.deepEqual((await f.cleanup.run([{ ...f.task, status, intent: status === 'stopped' ? 'stop' : 'run' }], async () => true)).skipped, [f.id]);
    assert.ok((await f.registered()).includes(join(f.workspace, 'candidate')));
  } finally { await f.close(); }
});

test('stopping a task retains source drafts while its generated caches are disposable', async () => {
  const f = await fixture();
  try {
    for (const side of ['baseline', 'candidate']) {
      await writeFile(join(f.workspace, side, 'source.txt'), 'Abandoned tracked edits');
      await writeFile(join(f.workspace, side, 'draft.txt'), 'Abandoned untracked draft');
      await mkdir(join(f.workspace, side, 'dist')); await writeFile(join(f.workspace, side, 'dist', 'cache'), 'Disposable');
    }
    const evaluation = `evaluation-${randomUUID()}.json`;
    await writeFile(join(f.metadata, evaluation), JSON.stringify({ released: true }));
    const task = { ...f.task, status: 'stopped' as const, intent: 'stop' as const, updatedAt: new Date().toISOString() };
    assert.deepEqual((await f.cleanup.run([task], async () => true)).removed, []);
    assert.ok((await f.registered()).includes(f.workspace));
    for (const side of ['baseline', 'candidate']) {
      assert.equal(await readFile(join(f.workspace, side, 'source.txt'), 'utf8'), 'Abandoned tracked edits');
      assert.equal(await readFile(join(f.workspace, side, 'draft.txt'), 'utf8'), 'Abandoned untracked draft');
      assert.ok(!(await readdir(join(f.workspace, side))).includes('dist'));
    }
    assert.ok((await readdir(f.metadata)).includes(evaluation));
    assert.equal(await readFile(join(f.metadata, 'evaluator.mjs'), 'utf8'), '// Retained evaluator');
    assert.equal((await cleanupGit(f.repository, ['show', `ada/change-${f.id}:source.txt`])).trim(), 'Committed source');
  } finally { await f.close(); }
});

test('resuming a stopped draft before removal preserves both registered worktrees', async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.workspace, 'candidate', 'source.txt'), 'Abandoned edits');
    let checks = 0;
    const task = { ...f.task, status: 'stopped' as const, intent: 'stop' as const };
    const result = await f.cleanup.run([task], async () => ++checks <= 3);
    assert.deepEqual(result.skipped, [f.id]);
    assert.ok((await f.registered()).includes(join(f.workspace, 'baseline')));
    assert.ok((await f.registered()).includes(join(f.workspace, 'candidate')));
  } finally { await f.close(); }
});

test('nonterminal tasks, recent completions and escaped proposal paths remain untouched', async () => {
  const f = await fixture();
  try {
    assert.deepEqual((await f.cleanup.run([{ ...f.task, status: 'waiting' }], async () => true)).skipped, [f.id]);
    assert.deepEqual((await new CandidateCleanup(f.data).run([{ ...f.task, updatedAt: new Date().toISOString() }], async () => true)).skipped, [f.id]);
    const proposal = JSON.parse(await readFile(join(f.metadata, 'proposal.json'), 'utf8')); proposal.workspace = f.repository;
    await writeFile(join(f.metadata, 'proposal.json'), JSON.stringify(proposal));
    assert.deepEqual((await new CandidateCleanup(f.data).run([f.task], async () => true)).errors, [f.id]);
    assert.ok((await f.registered()).includes(join(f.workspace, 'candidate')));
  } finally { await f.close(); }
});

test('unverifiable runtime state fails closed before any Git deletion', async () => {
  const f = await fixture();
  try {
    await mkdir(join(f.data, 'engine-releases')); await writeFile(join(f.data, 'engine-releases', 'active.json'), 'broken');
    const result = await f.cleanup.run([f.task], async () => true);
    assert.equal(result.errors.length, 1); assert.deepEqual(result.removed, []);
    assert.ok((await f.registered()).includes(join(f.workspace, 'candidate')));
  } finally { await f.close(); }
});

test('new runtime protection between removals preserves the newly protected candidate', async () => {
  const f = await fixture();
  try {
    const git = async (cwd: string, args: string[]) => {
      const output = await cleanupGit(cwd, args);
      if (args.includes('remove') && args.at(-1) === join(f.workspace, 'baseline')) {
        const releaseId = randomUUID(), root = join(f.data, 'runtime-releases', releaseId);
        await mkdir(root, { recursive: true });
        const manifest = JSON.stringify({ id: releaseId, proposalId: f.id, sourceCommit: 'a'.repeat(40) });
        await writeFile(join(root, 'release.json'), manifest);
        await writeFile(join(f.data, 'runtime-releases', 'active.json'), JSON.stringify({ current: { id: releaseId, hash: createHash('sha256').update(manifest).digest('hex') } }));
      }
      return output;
    };
    assert.deepEqual((await new CandidateCleanup(f.data, git).run([f.task], async () => true)).skipped, [f.id]);
    assert.ok((await f.registered()).includes(join(f.workspace, 'candidate')));
  } finally { await f.close(); }
});

test('cleanup Git uses Ada bundled toolchain when the system PATH has no Git', async () => {
  if (process.platform !== 'win32') return;
  const f = await fixture(), key = Object.keys(process.env).find(key => key.toLowerCase() === 'path') ?? 'PATH', prior = process.env[key];
  try {
    const tools = join(f.data, 'development', 'toolchain'), git = join(tools, 'git', 'cmd');
    await mkdir(git, { recursive: true });
    // A failing executable still proves resolution and child environment selection.
    await writeFile(join(tools, 'node.exe'), 'fixture');
    await copyFile(process.execPath, join(git, 'git.exe'));
    process.env[key] = '';
    await assert.rejects(cleanupGitFor(f.data)(f.repository, ['status']), error => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes(join(git, 'git.exe')));
      assert.ok(!error.message.includes('Git is unavailable'));
      return true;
    });
  } finally { process.env[key] = prior; await f.close(); }
});

for (const status of ['stopped', 'completed'] as const) test(`unverifiable relocated orphan drafts remain for ${status} tasks`, async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.workspace, 'candidate', 'draft.txt'), 'Abandoned draft');
    // Simulate the original repository being removed after a desktop relocation.
    await rm(join(f.repository, '.git'), { recursive: true });
    const task = { ...f.task, status, intent: status === 'stopped' ? 'stop' as const : 'run' as const };
    const result = await f.cleanup.run([task], async () => true);
    assert.deepEqual(result.removed, []);
    assert.equal(await readFile(join(f.workspace, 'candidate', 'draft.txt'), 'utf8'), 'Abandoned draft');
    assert.equal(await readFile(join(f.metadata, 'evaluator.mjs'), 'utf8'), '// Retained evaluator');
  } finally { await f.close(); }
});

test('orphan disposal refuses live registrations, external git markers and revoked authorization', async () => {
  const f = await fixture();
  try {
    assert.equal(await removeOrphanedWorktree(f.workspace, 'candidate', async () => true, true), false);
    await rm(join(f.workspace, 'candidate', '.git'));
    await writeFile(join(f.workspace, 'candidate', '.git'), `gitdir: ${join(f.directory, 'unrelated')}\n`);
    assert.equal(await removeOrphanedWorktree(f.workspace, 'candidate', async () => true, true), false);
    await writeFile(join(f.workspace, 'candidate', '.git'), `gitdir: ${join(f.directory, 'gone', '.git', 'worktrees', 'candidate')}\n`);
    assert.equal(await removeOrphanedWorktree(f.workspace, 'candidate', async () => false, true), false);
    assert.ok((await readdir(f.workspace)).includes('candidate'));
  } finally { await f.close(); }
});

test('automatic orphan cleanup preserves drafts and external junction targets', async () => {
  const f = await fixture();
  try {
    const external = join(f.directory, 'external'); await mkdir(external);
    await writeFile(join(external, 'sentinel.txt'), 'Retain external data');
    await symlink(external, join(f.workspace, 'candidate', 'dependency'), 'junction');
    await rm(join(f.repository, '.git'), { recursive: true });
    const result = await f.cleanup.run([{ ...f.task, status: 'stopped', intent: 'stop' }], async () => true);
    assert.deepEqual(result.removed, []);
    assert.equal(await readFile(join(external, 'sentinel.txt'), 'utf8'), 'Retain external data');
  } finally { await f.close(); }
});

test('orphan disposal refuses a linked worktree root', async () => {
  const f = await fixture();
  try {
    await cleanupGit(f.repository, ['worktree', 'remove', join(f.workspace, 'candidate')]);
    await symlink(f.repository, join(f.workspace, 'candidate'), 'junction');
    assert.equal(await removeOrphanedWorktree(f.workspace, 'candidate', async () => true, true), false);
    assert.equal(await readFile(join(f.repository, 'source.txt'), 'utf8'), 'Committed source');
  } finally { await f.close(); }
});
