import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { ChangeCandidates } from '../apps/server/src/self-change/candidates.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import { WindowsProcess, type ProcessRequest } from '../apps/server/src/work/process.ts';
import { RuntimeReleases } from '../apps/server/src/self-change/releases.ts';
import { RuntimeHost } from '../apps/server/src/self-change/host.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { startFixtureServer as startServer } from './self-change-runtime-fixture.ts';
import { DesktopRuntime } from '../apps/desktop/src/runtime-selection.ts';
import { EnginePackages } from '../apps/server/src/self-change/engine-packages.ts';
import { EngineState } from '../apps/server/src/self-change/engine-state.ts';
import type { Connection } from '../packages/protocol/src/index.ts';
import type { KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';
import { currentStorageSchema } from '../packages/protocol/src/storage-schema.ts';

const evaluator = `import {readFile} from 'node:fs/promises';
const observed=Number(await readFile('value.txt','utf8'));
console.log(JSON.stringify({checks:[{id:'correct-value',passed:observed===2,detail:'Observed value '+observed}],artifacts:[{name:'value',value:observed}]}));`;

test('complete engine staging checks both executable identities, retains exact bytes and refuses changed source or files', async () => {
  const f = await fixture();
  class Probe extends WindowsProcess {
    readonly seen: string[] = [];
    readonly git: string[][] = [];
    wrong = false;
    override async run(request: ProcessRequest) {
      if (!request.arguments.some(value => value.endsWith('engine-probe.cjs'))) {
        this.git.push(request.arguments); return super.run(request, signal, authorize);
      }
      const engine = request.arguments.at(-1)!; this.seen.push(engine);
      return { outcome: 'exited' as const, started: true, released: true, exitCode: 0, stderr: '', outputBytes: 1, truncated: false,
        stdout: JSON.stringify(engine === 'node' ? { protocol: 1, node: this.wrong ? 'v1.0.0' : 'v26.0.0', nativeStorage: true, schema: 19 } : { protocol: 1, electron: '46.0.0' }) };
    }
  }
  try {
    const proposal = randomUUID(), prepared = await f.candidates.create(f.taskId, proposal, f.input, signal, authorize);
    await f.candidates.evaluate(proposal, randomUUID(), 'baseline', signal, authorize);
    await writeFile(join(prepared.candidate, 'value.txt'), '2');
    await f.candidates.evaluate(proposal, randomUUID(), 'candidate', signal, authorize);
    const qualified = await f.candidates.qualify(proposal, signal, authorize), root = join(prepared.candidate, 'release/Ada');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: prepared.candidate, encoding: 'utf8' }).trim();
    assert.equal(git('branch', '--show-current'), `ada/change-${proposal}`);
    assert.notEqual(git('rev-parse', 'HEAD'), prepared.proposal.baselineCommit);
    assert.equal(git('status', '--porcelain'), '');
    assert.equal(git('show', `${prepared.proposal.baselineCommit}:value.txt`), '1');
    assert.equal(git('show', 'HEAD:value.txt'), '2');
    const build = { version: 'fixture', commit: qualified.sourceCommit, sourceHash: qualified.buildSourceHash, node: 'v26.0.0' };
    for (const path of ['Ada.exe', 'resources/app/main.cjs', 'resources/app/desktop-entry.cjs', 'resources/server/node.exe', 'resources/server/main.cjs', 'resources/server/runtime-entry.cjs', 'resources/server/engine-probe.cjs', 'resources/server/engine-worker.cjs', 'resources/server/engine-desktop-worker.cjs']) {
      await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), 'recorded executable fixture');
    }
    await writeFile(join(root, 'resources/server/runtime.json'), JSON.stringify({ protocol: 1, schema: 19, build }));
    await writeFile(join(root, 'resources/app/desktop.json'), JSON.stringify({ protocol: 1, electron: '46.0.0', build }));
    const probe = new Probe(), packages = new EnginePackages(f.directory, probe);
    const oldBuild = { ...build, commit: prepared.proposal.baselineCommit };
    await writeFile(join(root, 'resources/server/runtime.json'), JSON.stringify({ protocol: 1, schema: 19, build: oldBuild }));
    await writeFile(join(root, 'resources/app/desktop.json'), JSON.stringify({ protocol: 1, electron: '46.0.0', build: oldBuild }));
    await assert.rejects(packages.stage(proposal, randomUUID(), 'release/Ada', signal, authorize), error => {
      assert.ok(error instanceof Error); assert.match(error.message, /retry stage_engine_change with this same proposal/);
      assert.ok(error.message.includes(qualified.sourceCommit)); return true;
    });
    assert.deepEqual(probe.seen, [], 'A stale build is rejected before candidate executable probes.');
    await writeFile(join(root, 'resources/server/runtime.json'), JSON.stringify({ protocol: 1, schema: 19, build }));
    await assert.rejects(packages.stage(proposal, randomUUID(), 'release/Ada', signal, authorize), /built at another commit/);
    await writeFile(join(root, 'resources/app/desktop.json'), JSON.stringify({ protocol: 1, electron: '46.0.0', build }));
    const reference = await packages.stage(proposal, randomUUID(), 'release/Ada', signal, authorize);
    assert.deepEqual(probe.seen, ['node', 'electron']);
    assert.ok(probe.git.some(args => args.includes('ls-files')), 'Engine staging must retain its runtime-owned process runner for candidate qualification.');
    const retained = await packages.verify(reference);
    assert.equal(retained.manifest.sourceCommit, retained.manifest.build.commit, 'An installer must retain the same source commit used by its executable builds.');
    const installedCandidates = new ChangeCandidates(f.directory, undefined, retained.manifest.build.commit);
    const next = await installedCandidates.create(f.taskId, randomUUID(), f.input, signal, authorize);
    assert.equal(next.proposal.baselineCommit, qualified.sourceCommit, 'After upgrade clears active selection, the installed build commit still names the adopted source.');
    assert.equal(await readFile(join(next.baseline, 'value.txt'), 'utf8'), '2', 'The next installed change must retain the feature instead of starting from the older checkout HEAD.');
    assert.equal(retained.manifest.build.node, 'v26.0.0'); assert.equal(retained.manifest.electron, '46.0.0');
    assert.equal(await new RuntimeReleases(f.directory).selection(), null);
    const module = await releaseFixture(f);
    await module.releases.select(module.reference, null, randomUUID());
    await assert.rejects(new EngineState(f.directory).request({ id: randomUUID(), taskId: f.taskId, createdAt: new Date().toISOString(),
      target: reference, expected: null, mode: 'adopt', reason: 'An engine update must preserve the newer module too.' }), /rebase_self_change/);
    await module.releases.select(null, module.reference, randomUUID());
    await writeFile(join(root, 'Ada.exe'), 'new candidate output');
    assert.equal(await readFile(join(retained.root, 'Ada.exe'), 'utf8'), 'recorded executable fixture');
    probe.wrong = true;
    await assert.rejects(packages.stage(proposal, randomUUID(), 'release/Ada', signal, authorize), /does not match/);
    await writeFile(join(retained.root, 'Ada.exe'), 'tampered');
    await assert.rejects(packages.verify(reference), /differ from/);
    await writeFile(join(prepared.candidate, 'value.txt'), '3');
    await assert.rejects(packages.stage(proposal, randomUUID(), 'release/Ada', signal, authorize), /changed after its evaluation/);
  } finally { await f.close(); }
});
const signal = new AbortController().signal, authorize = async () => true;
async function fixture(script = evaluator) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada self change ')), repository = join(directory, 'repository'), taskId = randomUUID();
  await mkdir(repository);
  const git = (...args: string[]) => execFileSync('git', args, { cwd: repository, windowsHide: true, stdio: 'pipe', encoding: 'utf8' });
  git('init'); await writeFile(join(repository, 'value.txt'), '1'); await writeFile(join(repository, '.gitignore'), 'release/\n');
  await writeFile(join(repository, 'whitespace.txt'), 'original\n\n\n'); git('add', '.');
  git('-c', 'user.name=Ada fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Baseline');
  const files = new WorkspaceFiles(join(directory, 'workspaces', taskId)); await files.initialize();
  const retained = await files.write('evaluate.mjs', script, null, signal), candidates = new ChangeCandidates(directory, undefined, git('rev-parse', 'HEAD').trim());
  const input = { repository, benefit: 'Return the requested value.', affectedBehavior: ['Value calculation'], uncertainty: 'Only this synthetic example has been checked.',
    evaluator: { path: 'evaluate.mjs', hash: retained.hash }, criteria: [{ id: 'correct-value', description: 'The observed value equals two.', required: true }] };
  return { directory, repository, taskId, candidates, input, async close() {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada self change '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

test('managed self-change imports an updated bundled commit without resetting retained work', async () => {
  const f = await fixture();
  const managed = join(f.directory, 'development', 'checkout');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, stdio: 'pipe', encoding: 'utf8' }).trim();
  class FixtureGit extends WindowsProcess {
    override async run(request: ProcessRequest, signal: AbortSignal, authorize: () => Promise<boolean>) {
      signal.throwIfAborted(); assert.ok(await authorize());
      const stdout = git(request.cwd, ...request.arguments);
      return { outcome: 'exited' as const, started: true, released: true, exitCode: 0, stdout, stderr: '', outputBytes: Buffer.byteLength(stdout), truncated: false };
    }
  }
  try {
    await mkdir(dirname(managed), { recursive: true }); git(f.directory, 'clone', '--no-local', f.repository, managed);
    const custom = join(f.directory, 'custom'); git(f.directory, 'clone', '--no-local', f.repository, custom);
    const before = git(managed, 'rev-parse', 'HEAD');
    git(managed, 'checkout', '-b', 'retained-owner-work');
    await writeFile(join(f.repository, 'value.txt'), '2'); git(f.repository, 'add', '.');
    git(f.repository, '-c', 'user.name=Ada fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'Updated installed source');
    const updated = git(f.repository, 'rev-parse', 'HEAD'), development = join(f.directory, 'app', 'resources', 'development');
    execFileSync(process.execPath, [resolve('scripts/bundle-source.mjs'), f.repository, updated, join(development, 'source')], { windowsHide: true, stdio: 'pipe' });
    await mkdir(join(development, 'toolchain')); await mkdir(join(f.directory, 'development', 'toolchain'));
    await writeFile(join(development, 'toolchain.json'), JSON.stringify({ version: 1, node: process.version, bytes: 0, files: [] }));
    const candidates = new ChangeCandidates(f.directory, new FixtureGit(), updated);
    await assert.rejects(candidates.create(f.taskId, randomUUID(), { ...f.input, repository: custom }, signal, authorize), /missing from this checkout/);
    const prepared = await candidates.create(f.taskId, randomUUID(), { ...f.input, repository: managed }, signal, authorize);
    assert.equal(prepared.proposal.baselineCommit, updated);
    assert.equal(git(managed, 'rev-parse', 'HEAD'), before);
    assert.equal(git(managed, 'branch', '--show-current'), 'retained-owner-work');
    assert.equal(await readFile(join(managed, 'value.txt'), 'utf8'), '1');
    assert.equal(await readFile(join(prepared.baseline, 'value.txt'), 'utf8'), '2');
  } finally { await f.close(); }
});

test('self-change uses separate worktrees and retains baseline failures, candidate evidence, and later regressions', async () => {
  const f = await fixture();
  try {
    const id = randomUUID(), prepared = await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    const baseline = await f.candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize);
    assert.deepEqual(baseline.executionDesktop, { mode: 'isolated', geometryScope: 'private-desktop', ownerPlacementVerified: false });
    assert.equal(baseline.outcome, 'failed'); assert.deepEqual(baseline.artifacts, [{ name: 'value', value: 1 }]);
    await writeFile(join(prepared.candidate, 'value.txt'), '2');
    const successId = randomUUID(), candidate = await f.candidates.evaluate(id, successId, 'candidate', signal, authorize);
    assert.deepEqual(candidate.executionDesktop, baseline.executionDesktop);
    assert.equal(candidate.outcome, 'passed'); assert.notEqual(candidate.sourceHash, baseline.sourceHash);
    assert.equal(await readFile(join(f.repository, 'value.txt'), 'utf8'), '1');
    assert.equal(await readFile(join(prepared.baseline, 'value.txt'), 'utf8'), '1');
    await assert.rejects(f.candidates.evaluate(id, successId, 'candidate', signal, authorize), /EEXIST/);
    await writeFile(join(prepared.candidate, 'value.txt'), '3');
    assert.equal((await f.candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize)).outcome, 'failed');
    const reopened = await new ChangeCandidates(f.directory).inspect(id);
    assert.equal(reopened.evaluations.length, 3); assert.equal(reopened.evaluations[1]?.outcome, 'passed');
    assert.equal(reopened.comparison[0]?.candidate?.passed, false);
    assert.equal(reopened.proposal.criteria[0]?.description, f.input.criteria[0]?.description);
    const revisedEvaluator = `let text='';for await(const chunk of process.stdin)text+=chunk;
const {artifacts}=JSON.parse(text);console.log(JSON.stringify({checks:[{id:'positive-value',passed:artifacts[0].value>0,detail:'Observed '+artifacts[0].value}]}));`;
    const files = new WorkspaceFiles(join(f.directory, 'workspaces', f.taskId));
    const revised = await files.write('reassess.mjs', revisedEvaluator, null, signal);
    const reassessed = await f.candidates.reassess(f.taskId, id, randomUUID(), { reason: 'Compare a broader positivity criterion without discarding the exact-value requirement.',
      criteria: [{ id: 'positive-value', description: 'The observed value is positive.', required: true }], evaluator: { path: 'reassess.mjs', hash: revised.hash }, evaluations: [baseline.id, candidate.id] }, signal, authorize);
    assert.equal(reassessed.complete, true);
    assert.deepEqual(reassessed.reports.map(report => report.checks[0]?.detail), ['Observed 1', 'Observed 2']);
    assert.deepEqual(reassessed.reports[0]?.oldChecks, baseline.checks);
    const withReassessment = await f.candidates.inspect(id);
    assert.equal(withReassessment.evaluations[0]?.outcome, 'failed');
    assert.equal(withReassessment.reassessments.length, 1);
    assert.deepEqual(withReassessment.reassessments[0]?.revision.samples[1].artifacts, candidate.artifacts);
    await writeFile(join(prepared.baseline, 'value.txt'), '2');
    await assert.rejects(f.candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize), /baseline changed/);
  } finally { await f.close(); }
});

test('self-change rejects changed evaluators, dirty source checkouts and source mutation during evaluation', async () => {
  const f = await fixture(`import {writeFile} from 'node:fs/promises'; await writeFile('value.txt','2');\n${evaluator}`);
  try {
    await writeFile(join(f.repository, 'value.txt'), '9');
    await assert.rejects(f.candidates.create(f.taskId, randomUUID(), f.input, signal, authorize), /Commit or save/);
    await writeFile(join(f.repository, 'value.txt'), '1');
    const id = randomUUID(); await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    const result = await f.candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize);
    assert.equal(result.outcome, 'failed'); assert.match(result.error!, /Source changed/);
    assert.match(result.stdout, /observed-output|Observed value/);
    await writeFile(join(f.directory, 'self-changes', id, 'evaluator.mjs'), evaluator);
    await assert.rejects(f.candidates.inspect(id), /evaluator changed/);
  } finally { await f.close(); }
});

test('stopping an evaluator cancels its owned process and retains an incomplete outcome without adoption', async () => {
  const f = await fixture("process.stderr.write('ready'); setInterval(()=>{},1000);");
  const abort = new AbortController();
  class ObservedProcess extends WindowsProcess {
    override run(request: ProcessRequest, signal: AbortSignal, authorize: () => Promise<boolean>) {
      return super.run(request, signal, authorize, (channel, text) => { if (channel === 'stderr' && text.includes('ready')) abort.abort(); });
    }
  }
  try {
    const id = randomUUID(); await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    const candidates = new ChangeCandidates(f.directory, new ObservedProcess());
    const result = await candidates.evaluate(id, randomUUID(), 'candidate', abort.signal, authorize);
    assert.equal(result.outcome, 'cancelled'); assert.equal(result.released, true);
    assert.equal(result.checks.length, 0);
    const retained = await f.candidates.inspect(id); assert.equal(retained.evaluations.length, 1); assert.deepEqual(retained.unresolved, []);
    const interrupted = randomUUID(); await writeFile(join(f.directory, 'self-changes', id, `evaluation-${interrupted}.started`), '');
    assert.deepEqual((await f.candidates.inspect(id)).unresolved, [interrupted]);
    assert.equal(await readFile(join(f.repository, 'value.txt'), 'utf8'), '1');
  } finally { abort.abort(); await f.close(); }
});

test('runtime staging binds packaged bytes to the evaluated source and rejects later mutation', async () => {
  const f = await fixture();
  try {
    const id = randomUUID(), prepared = await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    await f.candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize);
    await writeFile(join(prepared.candidate, 'value.txt'), '2');
    await f.candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize);
    const qualified = await f.candidates.qualify(id, signal, authorize), packaged = join(prepared.candidate, 'release', 'server');
    await mkdir(packaged, { recursive: true });
    await writeFile(join(packaged, 'runtime.json'), JSON.stringify({ protocol: 1, schema: 19, build: { version: 'fixture', commit: qualified.sourceCommit, sourceHash: qualified.buildSourceHash, node: process.version } }));
    await writeFile(join(packaged, 'runtime-entry.cjs'), 'exports.startServer=()=>{};');
    const desktop = join(packaged, '..', 'app'); await mkdir(desktop);
    await writeFile(join(desktop, 'desktop.json'), JSON.stringify({ protocol: 1, electron: '44.4.5', build: { commit: qualified.sourceCommit, sourceHash: qualified.buildSourceHash } }));
    await writeFile(join(desktop, 'desktop-entry.cjs'), 'exports.desktopReady=Promise.resolve();');
    await writeFile(join(desktop, 'manager-entry.cjs'), 'exports.desktopReady=Promise.resolve();');
    const releases = new RuntimeReleases(f.directory);
    const build = { version: 'fixture', commit: qualified.sourceCommit, sourceHash: qualified.buildSourceHash, node: process.version };
    await writeFile(join(packaged, 'runtime.json'), JSON.stringify({ protocol: 1, schema: 19, build: { ...build, commit: prepared.proposal.baselineCommit } }));
    await assert.rejects(releases.stage(id, randomUUID(), 'release/server', signal, authorize), /retry stage_self_change with this same proposal/);
    await writeFile(join(packaged, 'runtime.json'), JSON.stringify({ protocol: 1, schema: 19, build }));
    await writeFile(join(desktop, 'desktop.json'), JSON.stringify({ protocol: 1, electron: '44.4.5', build: { ...build, commit: prepared.proposal.baselineCommit } }));
    await assert.rejects(releases.stage(id, randomUUID(), 'release/server', signal, authorize), /desktop package was built before qualified commit/);
    await writeFile(join(desktop, 'desktop.json'), JSON.stringify({ protocol: 1, electron: '44.4.5', build }));
    const sealed = await releases.stage(id, randomUUID(), 'release/server', signal, authorize);
    const verified = await releases.verify(sealed); assert.equal(verified.release.sourceHash, qualified.evaluation.sourceHash);
    assert.equal(verified.release.metadata.build.commit, verified.release.sourceCommit);
    assert.ok(verified.release.files.some(file => file.path === 'desktop/desktop-entry.cjs'));
    assert.equal(verified.release.metadata.desktop?.electron, '44.4.5');
    assert.equal(await releases.selection(), null, 'Staging does not adopt code.');
    const runtime = new DesktopRuntime(f.directory, '44.4.5');
    assert.equal(await runtime.begin(), null);
    await releases.select(sealed, null, randomUUID());
    const selected = await runtime.begin(); assert.equal(selected?.reference.id, sealed.id);
    assert.equal(selected?.entry, join(verified.root, 'desktop', 'desktop-entry.cjs'));
    await runtime.ready();
    const managerRuntime = new DesktopRuntime(f.directory, '44.4.5', 'manager');
    const managerSelected = await managerRuntime.begin();
    assert.equal(managerSelected?.entry, join(verified.root, 'desktop', 'manager-entry.cjs'));
    await managerRuntime.ready(); await managerRuntime.report(sealed);
    await runtime.report(null);
    assert.equal(JSON.parse(await readFile(join(f.directory, 'server-manager/runtime-status.json'), 'utf8')).reference.id, sealed.id);
    assert.equal(JSON.parse(await readFile(join(f.directory, 'desktop/runtime-status.json'), 'utf8')).reference, null, 'Manager readiness cannot satisfy client readiness.');
    await managerRuntime.begin();
    assert.equal(await new DesktopRuntime(f.directory, '44.4.5', 'manager').begin(), null, 'Interrupted manager boot is rejected in its own role.');
    assert.equal((await runtime.selected())?.reference.id, sealed.id);
    assert.equal((await new DesktopRuntime(f.directory, '44.4.5', 'server-start').selected())?.entry, join(verified.root, 'desktop', 'manager-entry.cjs'), 'Failed manager UI does not disable headless server startup.');
    await assert.rejects(new DesktopRuntime(f.directory, '45.0.0').selected(), /different Electron/);
    await runtime.begin(); // Simulate a process dying before desktopReady.
    assert.equal(await new DesktopRuntime(f.directory, '44.4.5').begin(), null);
    assert.equal(await runtime.selected(), null, 'A failed candidate cannot cause a relaunch loop.');
    await writeFile(join(packaged, 'runtime-entry.cjs'), 'throw new Error("modified build output");');
    assert.equal(await readFile(join(verified.root, 'runtime-entry.cjs'), 'utf8'), 'exports.startServer=()=>{};');
    await writeFile(join(verified.root, 'unexpected.cjs'), 'extra');
    await assert.rejects(releases.verify(sealed), /differ from the sealed/);
    await writeFile(join(prepared.candidate, 'value.txt'), '3');
    await assert.rejects(releases.stage(id, randomUUID(), 'release/server', signal, authorize), /changed after its evaluation/);
  } finally { await f.close(); }
});

async function releaseFixture(f: Awaited<ReturnType<typeof fixture>>, entry = 'exports.startServer=()=>{};', schema = currentStorageSchema) {
  const id = randomUUID(), prepared = await f.candidates.create(f.taskId, id, f.input, signal, authorize);
  await f.candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize);
  await writeFile(join(prepared.candidate, 'value.txt'), '2');
  await f.candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize);
  const qualified = await f.candidates.qualify(id, signal, authorize), packaged = join(prepared.candidate, 'release', 'server');
  await mkdir(packaged, { recursive: true });
  await writeFile(join(packaged, 'runtime.json'), JSON.stringify({ protocol: 1, schema, build: { version: 'fixture', commit: qualified.sourceCommit, sourceHash: qualified.buildSourceHash, node: process.version } }));
  await writeFile(join(packaged, 'runtime-entry.cjs'), entry);
  const releases = new RuntimeReleases(f.directory), sealed = await releases.stage(id, randomUUID(), 'release/server', signal, authorize);
  return { releases, reference: { id: sealed.id, hash: sealed.hash } };
}
async function retainedSwitch(persistence: Persistence, target: { id: string; hash: string }) {
  const taskId = randomUUID(), id = randomUUID();
  await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId, goal: 'Try a verified runtime change.', model: 'fixture' });
  const claim = (await persistence.work('claim', []))!; assert.equal(claim.taskId, taskId);
  await persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'request_runtime_change', request: { target, expected: null, mode: 'adopt', reason: 'Verify compatible runtime adoption and restoration.' }, resources: [] }, id);
  await persistence.work('markSent', claim, id);
  await persistence.work('observe', { id: randomUUID(), attemptId: id, outcome: 'succeeded', released: true, result: { requested: true } });
  await persistence.work('advance', claim, 'waiting', null, 'Retained fixture request.');
  return { id, taskId, createdAt: new Date().toISOString(), reason: 'Verify compatible runtime adoption and restoration.' };
}

test('new changes inherit the active source and stale sibling releases cannot replace it', async () => {
  const f = await fixture();
  try {
    const first = await releaseFixture(f), sibling = await releaseFixture(f);
    await first.releases.select(first.reference, null, randomUUID());
    const next = await f.candidates.create(f.taskId, randomUUID(), f.input, signal, authorize);
    assert.equal(await readFile(join(next.baseline, 'value.txt'), 'utf8'), '2', 'Baseline must include the running feature');
    assert.equal(await readFile(join(next.candidate, 'value.txt'), 'utf8'), '2');
    assert.equal(await readFile(join(f.repository, 'value.txt'), 'utf8'), '1', 'Development checkout stays independent');
    await assert.rejects(sibling.releases.request({ id: randomUUID(), taskId: f.taskId, createdAt: new Date().toISOString(),
      target: sibling.reference, expected: first.reference, mode: 'adopt', reason: 'Try a stale sibling.' }), /base.*changed|rebase_self_change/i);
    assert.equal((await first.releases.selection())?.current?.id, first.reference.id);
  } finally { await f.close(); }
});

test('the host rejects a stale adoption already queued on disk before replacing the server', async () => {
  const f = await fixture(); let host: RuntimeHost | undefined;
  try {
    const first = await releaseFixture(f), sibling = await releaseFixture(f);
    await first.releases.select(first.reference, null, randomUUID());
    let starts = 0;
    host = new RuntimeHost(f.directory, startServer, async () => { starts++; }, () => startServer);
    await host.start();
    const request = { id: randomUUID(), taskId: null, createdAt: new Date().toISOString(), target: sibling.reference,
      expected: first.reference, mode: 'adopt', reason: 'Stale request from an older runtime.' };
    const folder = join(f.directory, 'runtime-releases', 'switches'); await mkdir(folder, { recursive: true });
    await writeFile(join(folder, `${request.id}.json`), JSON.stringify(request));
    await until(async () => Boolean((await first.releases.switches()).find(value => value.request.id === request.id)?.result));
    const result = (await first.releases.switches()).find(value => value.request.id === request.id)!.result!;
    assert.equal(result.status, 'failed'); assert.match(result.error!, /rebase_self_change/);
    assert.equal(starts, 1, 'Stale code must never start');
    assert.equal((await first.releases.selection())?.current?.id, first.reference.id);
  } finally { await host?.close(); await f.close(); }
});

test('legacy active releases recover their verified committed source rather than development HEAD', async () => {
  const f = await fixture();
  try {
    const first = await releaseFixture(f), verified = await first.releases.verify(first.reference);
    delete verified.release.sourceCommit; delete verified.release.base;
    const bytes = JSON.stringify(verified.release);
    await writeFile(join(verified.root, 'release.json'), bytes);
    const legacy = { id: first.reference.id, hash: createHash('sha256').update(bytes).digest('hex') };
    await first.releases.select(legacy, null, randomUUID());
    const prepared = await f.candidates.create(f.taskId, randomUUID(), f.input, signal, authorize);
    assert.equal(await readFile(join(prepared.candidate, 'value.txt'), 'utf8'), '2');
  } finally { await f.close(); }
});

test('an installed build uses its recorded source commit even when development HEAD moved', async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.repository, 'value.txt'), '999');
    execFileSync('git', ['-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-am', 'Unshipped development'], { cwd: f.repository, windowsHide: true, stdio: 'pipe' });
    const prepared = await f.candidates.create(f.taskId, randomUUID(), f.input, signal, authorize);
    assert.equal(await readFile(join(prepared.baseline, 'value.txt'), 'utf8'), '1');
    assert.equal(await readFile(join(f.repository, 'value.txt'), 'utf8'), '999');
  } finally { await f.close(); }
});

test('same-base rebase reuses evaluated workspaces and preserves qualification', async () => {
  const f = await fixture();
  try {
    const id = randomUUID(), unusedId = randomUUID(), prepared = await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    await writeFile(join(prepared.candidate, 'value.txt'), '2');
    await f.candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize);
    await f.candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize);
    const before = await f.candidates.qualify(id, signal, authorize);
    const next = await f.candidates.rebase(f.taskId, unusedId, id, signal, authorize);
    assert.equal(next.proposal.id, id);
    assert.equal(next.candidate, prepared.candidate);
    assert.equal(next.requiresEvaluation, false);
    assert.deepEqual(await f.candidates.qualify(id, signal, authorize), before);
    await assert.rejects(f.candidates.inspect(unusedId), /ENOENT/);
    await writeFile(join(prepared.candidate, 'value.txt'), '3');
    assert.equal((await f.candidates.rebase(f.taskId, randomUUID(), id, signal, authorize)).requiresEvaluation, true);
    await assert.rejects(f.candidates.rebase(randomUUID(), randomUUID(), id, signal, authorize), /belonging/);
    await assert.rejects(f.candidates.rebase(f.taskId, randomUUID(), id, signal, async () => false), /authoriz|Stopped/i);
    const stopped = new AbortController(); stopped.abort();
    await assert.rejects(f.candidates.rebase(f.taskId, randomUUID(), id, stopped.signal, authorize));
  } finally { await f.close(); }
});

test('rebasing preserves unfinished tracked and untracked edits without requiring or inventing a passing evaluation', async () => {
  const f = await fixture();
  try {
    const id = randomUUID(), prepared = await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: prepared.candidate, windowsHide: true, stdio: 'pipe', encoding: 'utf8' }).trim();
    await writeFile(join(prepared.candidate, 'value.txt'), '2'); git('add', 'value.txt');
    await writeFile(join(prepared.candidate, 'new-café.bin'), Buffer.from([0, 1, 255, 5]));
    const beforeHead = git('rev-parse', 'HEAD'), beforeIndex = git('diff', '--cached', '--binary');
    const next = await f.candidates.rebase(f.taskId, randomUUID(), id, signal, authorize);
    assert.equal(await readFile(join(next.candidate, 'value.txt'), 'utf8'), '2');
    assert.deepEqual(await readFile(join(next.candidate, 'new-café.bin')), Buffer.from([0, 1, 255, 5]));
    assert.equal(git('rev-parse', 'HEAD'), beforeHead); assert.equal(git('diff', '--cached', '--binary'), beforeIndex);
    assert.equal(git('status', '--porcelain').includes('new-caf'), true);
    assert.equal(next.requiresEvaluation, true); assert.deepEqual((await f.candidates.inspect(next.proposal.id)).evaluations, []);
    await assert.rejects(f.candidates.qualify(next.proposal.id, signal, authorize), /passing candidate/);
  } finally { await f.close(); }
});

test('rebasing carries the task edits onto active features and requires fresh evaluation', async () => {
  const f = await fixture();
  try {
    const first = await releaseFixture(f);
    const id = randomUUID(), stale = await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    await f.candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize);
    await writeFile(join(stale.candidate, 'value.txt'), '2');
    await writeFile(join(stale.candidate, 'second-feature.txt'), 'Keep this task edit');
    await writeFile(join(stale.candidate, 'whitespace.txt'), 'updated\n\n\n');
    await f.candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize);
    await first.releases.select(first.reference, null, randomUUID());
    const rebased = await f.candidates.rebase(f.taskId, randomUUID(), id, signal, authorize);
    assert.deepEqual(rebased.conflicts, []);
    assert.equal(await readFile(join(rebased.baseline, 'value.txt'), 'utf8'), '2');
    assert.equal(await readFile(join(rebased.candidate, 'second-feature.txt'), 'utf8'), 'Keep this task edit');
    assert.equal((await readFile(join(rebased.candidate, 'whitespace.txt'), 'utf8')).replaceAll('\r\n', '\n'), 'updated\n\n\n');
    assert.equal(rebased.proposal.base?.runtime?.id, first.reference.id);
    await assert.rejects(f.candidates.qualify(rebased.proposal.id, signal, authorize), /Compare the original baseline/);
    await f.candidates.evaluate(rebased.proposal.id, randomUUID(), 'baseline', signal, authorize);
    await f.candidates.evaluate(rebased.proposal.id, randomUUID(), 'candidate', signal, authorize);
    await f.candidates.qualify(rebased.proposal.id, signal, authorize);
    assert.equal((await f.candidates.inspect(id)).proposal.baselineCommit, stale.proposal.baselineCommit);
  } finally { await f.close(); }
});

test('rebasing reports overlapping edits without overwriting the active change', async () => {
  const f = await fixture(evaluator.replace('observed===2', 'true'));
  try {
    const first = await releaseFixture(f);
    const id = randomUUID(), stale = await f.candidates.create(f.taskId, id, f.input, signal, authorize);
    await f.candidates.evaluate(id, randomUUID(), 'baseline', signal, authorize);
    await writeFile(join(stale.candidate, 'value.txt'), '3');
    await f.candidates.evaluate(id, randomUUID(), 'candidate', signal, authorize);
    await first.releases.select(first.reference, null, randomUUID());
    const rebased = await f.candidates.rebase(f.taskId, randomUUID(), id, signal, authorize);
    assert.deepEqual(rebased.conflicts, ['value.txt']);
    const conflict = await readFile(join(rebased.candidate, 'value.txt'), 'utf8');
    assert.match(conflict, /<<<<<<<[\s\S]*2[\s\S]*=======[\s\S]*3[\s\S]*>>>>>>>/);
    await assert.rejects(f.candidates.evaluate(rebased.proposal.id, randomUUID(), 'candidate', signal, authorize), /Resolve the candidate merge conflicts/);
    assert.equal((await first.releases.selection())?.current?.id, first.reference.id);
  } finally { await f.close(); }
});
async function until(predicate: () => Promise<boolean>) {
  const end = Date.now() + 15000;
  while (!await predicate()) { if (Date.now() > end) throw new Error('Runtime transition did not settle.'); await new Promise(resolve => setTimeout(resolve, 25)); }
}

test('provisional runtime replacement and restoration preserve later owner input and explicit Stops in the same database', { timeout: 30000 }, async () => {
  const f = await fixture(); let host: RuntimeHost | undefined, persistence: Persistence | undefined;
  try {
    const { releases, reference } = await releaseFixture(f);
    persistence = new Persistence(join(f.directory, 'ada.sqlite')); await persistence.ready;
    const adopt = await retainedSwitch(persistence, reference), restore = { id: randomUUID() }, stopped = await retainedSwitch(persistence, reference);
    let connection: Connection | undefined, candidateStarts = 0;
    host = new RuntimeHost(f.directory, startServer, async server => { connection = server.connection; }, () => async (...args) => { candidateStarts++; return startServer(...args); });
    const running = await host.start();
    assert.equal(await running.switchReady(adopt.taskId, adopt.id), 'ready', JSON.stringify(await persistence.work('attempt', adopt.id)));
    await releases.request({ ...adopt, target: reference, expected: null, mode: 'adopt' });
    await until(async () => (await releases.switches()).find(entry => entry.request.id === adopt.id)?.result?.status === 'adopted');
    assert.equal(candidateStarts, 1); assert.equal((await releases.selection())?.provisional, true);
    const inputId = randomUUID(), response = await fetch(`http://127.0.0.1:${connection!.port}/v1/input`, { method: 'POST', headers: { Authorization: `Bearer ${connection!.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 1, conversationId: 'main', commandId: inputId, content: 'A note received after provisional adoption.' }) });
    assert.equal(response.status, 200);
    const current = (await persistence.work('task', stopped.taskId))!;
    await persistence.work('apply', { kind: 'stop', commandId: randomUUID(), taskId: current.id, revision: current.revision });
    await host.close();
    host = new RuntimeHost(f.directory, startServer, async server => { connection = server.connection; }, () => async (...args) => { candidateStarts++; return startServer(...args); });
    await host.start(); assert.equal(candidateStarts, 2, 'Restart loads the selected provisional runtime.');
    const restoreRequest = () => fetch(`http://127.0.0.1:${connection!.port}/v1/runtime/restore`, { method: 'POST', headers: { Authorization: `Bearer ${connection!.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ id: restore.id, expected: reference }) });
    assert.equal((await restoreRequest()).status, 200); assert.equal((await restoreRequest()).status, 200);
    await until(async () => (await releases.switches()).find(entry => entry.request.id === restore.id)?.result?.status === 'adopted');
    assert.equal((await releases.selection())?.current, null);
    assert.equal((await restoreRequest()).status, 200, 'A lost restoration acknowledgement is safe to retry after replacement.');
    assert.equal((await releases.switches()).filter(entry => entry.request.id === restore.id).length, 1);
    assert.equal((await persistence.snapshot()).messages.find(message => message.commandId === inputId)?.content, 'A note received after provisional adoption.');
    assert.equal((await persistence.work('task', stopped.taskId))?.intent, 'stop');
    assert.equal(candidateStarts, 2);
  } finally { await host?.close(); await persistence?.close(); await f.close(); }
});

test('the default host loads a sealed CommonJS entry and recovers an interrupted provisional boot', { timeout: 30000 }, async () => {
  const f = await fixture(); let host: RuntimeHost | undefined, persistence: Persistence | undefined;
  try {
    // Synthetic artifact identities exercise the plugin-less fixture through the real CommonJS loader.
    const entry = `exports.startServer=require(${JSON.stringify(resolve('dist/tests/self-change-runtime-fixture.cjs'))}).startFixtureServer;`;
    const { releases, reference } = await releaseFixture(f, entry);
    persistence = new Persistence(join(f.directory, 'ada.sqlite')); await persistence.ready;
    const request = await retainedSwitch(persistence, reference); let publications = 0;
    host = new RuntimeHost(f.directory, startServer, async () => { publications++; });
    await host.start(); await releases.request({ ...request, target: reference, expected: null, mode: 'adopt' });
    await until(async () => (await releases.switches())[0]?.result?.status === 'adopted');
    assert.equal(publications, 2);
    await host.close();
    await releases.beginBoot(reference);
    host = new RuntimeHost(f.directory, startServer, async () => { publications++; }, () => { throw new Error('An interrupted boot must fall back before loading this candidate.'); });
    await host.start();
    assert.equal((await releases.selection())?.current, null);
    assert.equal(publications, 3);
    assert.equal((await persistence.work('task', request.taskId))?.intent, 'run');
  } finally { await host?.close(); await persistence?.close(); await f.close(); }
});

test('an incompatible runtime schema is rejected before candidate loading and leaves the current server available', { timeout: 30000 }, async () => {
  const f = await fixture(); let host: RuntimeHost | undefined;
  try {
    const { releases, reference } = await releaseFixture(f, undefined, currentStorageSchema - 1);
    let candidateLoads = 0, publications = 0;
    host = new RuntimeHost(f.directory, startServer, async () => { publications++; }, () => { candidateLoads++; return startServer; });
    const running = await host.start();
    const request = { id: randomUUID(), taskId: null, target: reference, expected: null, mode: 'adopt' as const,
      reason: 'Verify migration is required before incompatible activation.', createdAt: new Date().toISOString() };
    await releases.request(request);
    await until(async () => Boolean((await releases.switches())[0]?.result));
    const result = (await releases.switches())[0]!.result!;
    assert.equal(result.status, 'failed'); assert.match(result.error!, /requires a data migration/);
    assert.equal(candidateLoads, 0); assert.equal(publications, 1); assert.equal(await releases.selection(), null);
    const response = await fetch(`http://127.0.0.1:${running.connection.port}/v1/health`, {
      headers: { Authorization: `Bearer ${running.connection.token}` } });
    assert.equal(response.status, 200);
  } finally { await host?.close(); await f.close(); }
});

test('a candidate startup failure resumes the previous runtime and retains a failed deployment record', { timeout: 30000 }, async () => {
  const f = await fixture(); let host: RuntimeHost | undefined, persistence: Persistence | undefined;
  try {
    const { releases, reference } = await releaseFixture(f);
    persistence = new Persistence(join(f.directory, 'ada.sqlite')); await persistence.ready;
    const request = await retainedSwitch(persistence, reference), cancelled = await retainedSwitch(persistence, reference); let publications = 0;
    const stopped = (await persistence.work('task', cancelled.taskId))!;
    await persistence.work('apply', { kind: 'stop', commandId: randomUUID(), taskId: stopped.id, revision: stopped.revision });
    host = new RuntimeHost(f.directory, startServer, async () => { publications++; }, () => async () => { throw new Error('Synthetic startup regression.'); });
    const running = await host.start(); assert.equal(await running.switchReady(request.taskId, request.id), 'ready', JSON.stringify(await persistence.work('attempt', request.id)));
    await releases.request({ ...request, target: reference, expected: null, mode: 'adopt' });
    await until(async () => (await releases.switches())[0]?.result?.status === 'failed');
    assert.equal(publications, 2, JSON.stringify((await releases.switches())[0]?.result)); assert.equal(await releases.selection(), null);
    assert.match((await releases.switches())[0]?.result?.error, /Synthetic startup regression/);
    assert.equal((await persistence.work('task', request.taskId))?.intent, 'run');
    await releases.request({ ...cancelled, target: reference, expected: null, mode: 'adopt' });
    await until(async () => (await releases.switches()).find(entry => entry.request.id === cancelled.id)?.result?.status === 'rejected');
    assert.equal(publications, 2, 'A stopped request cannot start another runtime.');
  } finally { await host?.close(); await persistence?.close(); await f.close(); }
});

test('repeated runtime adoption and restoration retain long history, newer controls and failed candidate outcomes', { timeout: 600000 }, async () => {
  const rounds = Number(process.env.ADA_CHANGE_ROUNDS ?? 3), history = Number(process.env.ADA_CHANGE_HISTORY ?? 20);
  assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && rounds <= 100);
  assert.ok(Number.isSafeInteger(history) && history >= 0 && history <= 10000);
  const f = await fixture(); let host: RuntimeHost | undefined, persistence: Persistence | undefined;
  const trace: unknown[] = [];
  try {
    const { releases, reference } = await releaseFixture(f);
    persistence = new Persistence(join(f.directory, 'ada.sqlite')); await persistence.ready;
    const originals: KnowledgeRevision[] = [];
    for (let index = 0; index < history; index++) originals.push(await persistence.knowledge('capture', {
      id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: `Synthetic retained history ${index}.` } }));
    const stoppedId = randomUUID();
    await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId: stoppedId, goal: 'Synthetic stopped work.', model: 'fixture' });
    await persistence.work('apply', { kind: 'stop', commandId: randomUUID(), taskId: stoppedId, revision: (await persistence.work('task', stoppedId))!.revision });
    let rejectCandidate = false, connection: Connection | undefined;
    const makeHost = () => new RuntimeHost(f.directory, startServer, async server => { connection = server.connection; }, () => async (...args) => {
      if (rejectCandidate) throw new Error('Scheduled synthetic startup regression.');
      return startServer(...args);
    });
    host = makeHost(); await host.start();
    for (let round = 0; round < rounds; round++) {
      rejectCandidate = round % 4 === 3;
      const request = { id: randomUUID(), taskId: null, expected: null, target: reference, mode: 'adopt' as const,
        reason: 'Synthetic repeated update history.', createdAt: new Date().toISOString() };
      await releases.request(request);
      await until(async () => Boolean((await releases.switches()).find(item => item.request.id === request.id)?.result));
      const adopted = (await releases.switches()).find(item => item.request.id === request.id)!.result!;
      assert.equal(adopted.status, rejectCandidate ? 'failed' : 'adopted'); trace.push({ round, request, result: adopted });
      const note: KnowledgeRevision = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: {
        kind: 'source', origin: 'owner', text: `New owner evidence after update ${round}.` } });
      if (!rejectCandidate) {
        const restore = { ...request, id: randomUUID(), expected: reference, target: null, mode: 'restore' as const };
        await releases.request(restore); await releases.request(restore);
        await until(async () => Boolean((await releases.switches()).find(item => item.request.id === restore.id)?.result));
        const result = (await releases.switches()).find(item => item.request.id === restore.id)!.result!;
        assert.equal(result.status, 'adopted'); trace.push({ round, request: restore, result });
      }
      assert.equal((await releases.selection())?.current ?? null, null);
      assert.equal((await persistence.work('task', stoppedId))!.intent, 'stop');
      assert.equal((await persistence.knowledge('inspect', note.recordId))!.revisionId, note.revisionId);
      assert.equal((await persistence.knowledge('inspect', originals.at(-1)?.recordId ?? note.recordId))!.revisionId, originals.at(-1)?.revisionId ?? note.revisionId);
      if (round % 5 === 4) { await host.close(); host = makeHost(); await host.start(); }
      const response = await fetch(`http://127.0.0.1:${connection!.port}/v1/health`, { headers: { Authorization: `Bearer ${connection!.token}` } });
      assert.equal(response.status, 200);
    }
    assert.equal((await releases.switches()).length, trace.length);
    if (process.env.ADA_CHANGE_ROUNDS) {
      const output = resolve('tmp/self-change-histories'); await mkdir(output, { recursive: true });
      await writeFile(join(output, `${randomUUID()}.json`), JSON.stringify({ rounds, history, passed: true, trace, preservedStoppedTask: stoppedId,
        limits: 'Compatible server runtimes; recorded startup regressions. Does not test Electron-engine replacement or schema migration.' }, null, 2));
    }
  } finally { await host?.close(); await persistence?.close(); await f.close(); }
});
