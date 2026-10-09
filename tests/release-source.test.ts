import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { requireIntegratedSource } from '../apps/server/src/self-change/release-source.ts';

const run = promisify(execFile);
test('release gate refuses missing adopted commits, survives restart, and accepts their integration', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada release gate '));
  const git = async (...args: string[]) => (await run('git', args, { cwd: directory, windowsHide: true })).stdout.trim();
  try {
    await git('init', '-b', 'main'); await git('config', 'user.name', 'Ada test'); await git('config', 'user.email', 'ada@example.invalid');
    await writeFile(join(directory, 'code.txt'), 'baseline'); await git('add', 'code.txt'); await git('commit', '-m', 'Baseline');
    const baseline = await git('rev-parse', 'HEAD');
    for (const [folder, code] of [['runtime-releases', 'client edit'], ['engine-releases', 'server edit']] as const) {
      await writeFile(join(directory, 'code.txt'), code); await git('add', 'code.txt'); await git('commit', '-m', code);
      const id = randomUUID(), path = join(directory, 'data', folder, id), commit = await git('rev-parse', 'HEAD');
      const manifest = JSON.stringify({ id, proposalId: randomUUID(), sourceCommit: commit });
      await mkdir(path, { recursive: true }); await writeFile(join(path, 'release.json'), manifest);
      await writeFile(join(path, '..', 'active.json'), JSON.stringify({ version: 1, current: { id, hash: createHash('sha256').update(manifest).digest('hex') },
        previous: null, checkpointId: randomUUID(), adoptedAt: new Date().toISOString() }));
    }
    const combined = await git('rev-parse', 'HEAD'); await git('checkout', '--detach', baseline);
    await assert.rejects(requireIntegratedSource(directory, join(directory, 'data')), /missing Ada's adopted commit/);
    await assert.rejects(requireIntegratedSource(directory, join(directory, 'data')), /Candidate worktrees and owner data were preserved/);
    await git('merge', '--ff-only', combined);
    assert.equal((await requireIntegratedSource(directory, join(directory, 'data'))).length, 2);
    // Cherry-picking onto a distinct development commit preserves the patches with new commit IDs.
    const first = (await git('rev-list', '--reverse', `${baseline}..${combined}`)).split('\n');
    await git('checkout', '--detach', baseline); await writeFile(join(directory, 'docs.txt'), 'independent development');
    await git('add', 'docs.txt'); await git('commit', '-m', 'Development docs');
    for (const commit of first) await git('cherry-pick', commit);
    assert.notEqual(await git('rev-parse', 'HEAD'), combined);
    assert.equal((await requireIntegratedSource(directory, join(directory, 'data'))).length, 2);
    const enginePath = join(directory, 'data/engine-releases/active.json');
    const engine = JSON.parse(await readFile(enginePath, 'utf8'));
    await writeFile(enginePath + '.recovery', JSON.stringify({ value: engine, hash: createHash('sha256').update(JSON.stringify(engine)).digest('hex') }));
    await rm(enginePath);
    assert.equal((await requireIntegratedSource(directory, join(directory, 'data'))).length, 2, 'A recovered engine selection retains its proven equivalent source commit.');
    await writeFile(join(directory, 'code.txt'), 'uncommitted reversion');
    await assert.rejects(requireIntegratedSource(directory, join(directory, 'data'), 'git', true), /Commit the validated source/);
    await git('restore', 'code.txt');
    const selection = JSON.parse(await readFile(join(directory, 'data/runtime-releases/active.json'), 'utf8'));
    await writeFile(join(directory, 'data/runtime-releases', selection.current.id, 'release.json'), '{}');
    await assert.rejects(requireIntegratedSource(directory, join(directory, 'data')), /manifest changed/);
    assert.deepEqual(await requireIntegratedSource(directory, join(directory, 'uninstalled')), []);
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('cherry-pick comparison cannot omit unique changes from an adopted merge', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada merge release gate '));
  const git = async (...args: string[]) => (await run('git', args, { cwd: directory, windowsHide: true })).stdout.trim();
  try {
    await git('init', '-b', 'main'); await git('config', 'user.name', 'Ada test'); await git('config', 'user.email', 'ada@example.invalid');
    await writeFile(join(directory, 'base.txt'), 'baseline'); await git('add', '.'); await git('commit', '-m', 'Baseline');
    const baseline = await git('rev-parse', 'HEAD');
    await git('checkout', '-b', 'left'); await writeFile(join(directory, 'left.txt'), 'left'); await git('add', '.'); await git('commit', '-m', 'Left');
    const left = await git('rev-parse', 'HEAD');
    await git('checkout', '-b', 'right', baseline); await writeFile(join(directory, 'right.txt'), 'right'); await git('add', '.'); await git('commit', '-m', 'Right');
    const right = await git('rev-parse', 'HEAD'); await git('merge', '--no-ff', 'left', '-m', 'Adopted merge');
    await writeFile(join(directory, 'merge-only.txt'), 'unique merge behavior'); await git('add', '.'); await git('commit', '--amend', '--no-edit');
    const commit = await git('rev-parse', 'HEAD'), id = randomUUID(), folder = join(directory, 'data/runtime-releases', id);
    const manifest = JSON.stringify({ id, proposalId: randomUUID(), sourceCommit: commit }); await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'release.json'), manifest); await writeFile(join(folder, '..', 'active.json'), JSON.stringify({ current: { id, hash: createHash('sha256').update(manifest).digest('hex') } }));
    await git('checkout', '-b', 'development', baseline); await writeFile(join(directory, 'docs.txt'), 'independent docs'); await git('add', '.'); await git('commit', '-m', 'Docs');
    await git('cherry-pick', left, right);
    await assert.rejects(requireIntegratedSource(directory, join(directory, 'data')), /Adopted merge commits require preserved merge ancestry/);
    await git('merge', '--no-ff', commit, '-m', 'Preserve the adopted merge');
    assert.equal((await requireIntegratedSource(directory, join(directory, 'data'))).length, 1);
    assert.equal(await readFile(join(directory, 'merge-only.txt'), 'utf8'), 'unique merge behavior');
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
