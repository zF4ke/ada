import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import { PluginTaskLibrary, pluginLibraryTools } from '../apps/server/src/plugins/task-tools.ts';
import { PluginPackages, PluginSelections, digest, canonical } from '../packages/plugins/src/index.ts';
import { withFileLock } from '../packages/plugins/src/files.ts';
import { processStartIdentity } from '../packages/plugins/src/process-identity.ts';
import { PluginRuntime } from '../apps/server/src/plugins/runtime.ts';
import { PluginManager } from '../apps/server/src/plugins/manager.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { readPluginData, writePluginData } from '../apps/server/src/plugins/protected-state.ts';
import type { PluginManifest } from '../packages/protocol/src/plugins.ts';
import type { Task } from '../packages/protocol/src/work.ts';
import { taskToolCatalog } from '../apps/server/src/work/tool-catalog.ts';
import { requiresStandaloneOperation } from '../apps/server/src/work/operation-policy.ts';

async function fixture(t: test.TestContext, compiled = false) {
  const directory = await mkdtemp(join(tmpdir(), 'ada-plugin-task-')); t.after(() => rm(directory, { force: true, recursive: true }));
  const release = digest('task-base'), content = Buffer.from('export default {handlers:{}};');
  const manifest: PluginManifest = { format: 1, id: 'test.task-library', version: '1.0.0', name: 'Task library fixture', description: 'Managed task fixture', license: 'MIT', hosts: ['server', 'desktop'], engines: { ada: '*', pluginApi: '1' }, entries: compiled ? { desktop: 'index.mjs' } : { server: 'index.mjs' }, dependencies: {}, after: [], conflicts: [], grants: ['network.read'], files: [{ path: 'index.mjs', bytes: content.length, sha256: digest(content) }], contributes: {} };
  const packages = new PluginPackages(directory), selections = new PluginSelections(directory, release), runtime = new PluginRuntime({ directory, packages, selections });
  const installed = await packages.publish(manifest, new Map([['index.mjs', content]]), { kind: 'bundled', release }, new AbortController().signal);
  let task: Pick<Task, 'intent' | 'purpose'> = { intent: 'run', purpose: 'owner' }; const getTask = async () => task;
  t.after(() => runtime.close()); return { directory, packages, selections, runtime, installed, getTask, setTask: (value: typeof task) => { task = value; } };
}
const signal = () => new AbortController().signal;
test('plugin development guidance loads only when requested and does not enable packages', async t => {
  const f = await fixture(t), manager = new PluginManager({ ...f, adaVersion: '0.16.0', host: { kind: 'server', id: 'task-host', local: true } }), tools = new PluginTaskLibrary(f.directory, manager, f.getTask); t.after(() => manager.close());
  const ordinary = await tools.execute('owner', randomUUID(), 'inspect_ada_plugins', {}, signal(), async () => true);
  assert.equal(Object.hasOwn(ordinary.value as object, 'development'), false);
  const requested = await tools.execute('owner', randomUUID(), 'inspect_ada_plugins', { development: true }, signal(), async () => true);
  assert.equal(typeof (requested.value as { development?: unknown }).development, 'string');
  assert.equal((await f.selections.read()).active.generation, 0);
});
test('native library tools are deferred, standalone, schema-validated and owner-task fenced', async t => {
  const f = await fixture(t), manager = new PluginManager({ ...f, adaVersion: '0.16.0', host: { kind: 'server', id: 'task-host', local: true } }), tools = new PluginTaskLibrary(f.directory, manager, f.getTask); t.after(() => manager.close());
  assert.deepEqual(taskToolCatalog(pluginLibraryTools).map(tool => tool.function.name), ['discover_tools']); assert.equal(requiresStandaloneOperation('manage_ada_plugins'), true);
  const validate = new Ajv({ strict: false }).compile(pluginLibraryTools[1]!.function.parameters);
  assert.equal(validate({ action: 'enable', expectedGeneration: 0 }), false); assert.equal(validate({ action: 'enable', expectedGeneration: 0, package: f.installed.reference, grants: ['network.read'] }), true);
  assert.equal(validate({ action: 'cancel-pending', expectedGeneration: 0 }), false);
  f.setTask({ intent: 'run', purpose: 'memory-review' }); await assert.rejects(() => tools.prepare('owner', 'manage_ada_plugins'), /owner task/);
  f.setTask({ intent: 'pause', purpose: 'owner' }); await assert.rejects(() => tools.execute('owner', randomUUID(), 'inspect_ada_plugins', {}, signal(), async () => true), /owner task/);
  f.setTask({ intent: 'run', purpose: 'owner' }); const denied = await tools.execute('owner', randomUUID(), 'manage_ada_plugins', { action: 'enable', expectedGeneration: 0, package: f.installed.reference, grants: [] }, signal(), async () => false); assert.equal(denied.outcome, 'cancelled'); assert.equal((await f.selections.read()).active.generation, 0);
});
test('native task toggle is idempotent, retains package bytes on disable and restart never replays its receipt', async t => {
  const f = await fixture(t), manager = new PluginManager({ ...f, adaVersion: '0.16.0', host: { kind: 'server', id: 'task-host', local: true } }), tools = new PluginTaskLibrary(f.directory, manager, f.getTask); t.after(() => manager.close());
  const id = randomUUID(), args = { action: 'enable', expectedGeneration: 0, package: f.installed.reference, grants: ['network.read'] };
  const first = await tools.execute('owner', id, 'manage_ada_plugins', args, signal(), async () => true); assert.equal(first.outcome, 'succeeded'); assert.equal((await f.selections.read()).active.generation, 1);
  assert.deepEqual(await tools.execute('owner', id, 'manage_ada_plugins', args, signal(), async () => true), first); assert.equal((await f.selections.read()).active.generation, 1);
  await assert.rejects(() => tools.execute('owner', id, 'manage_ada_plugins', { ...args, grants: [] }, signal(), async () => true), /reused/);
  assert.deepEqual(await new PluginTaskLibrary(f.directory, manager, f.getTask).recover('owner', id, 'manage_ada_plugins'), first);
  const disabled = await tools.execute('owner', randomUUID(), 'manage_ada_plugins', { action: 'disable', expectedGeneration: 1, package: f.installed.reference }, signal(), async () => true); assert.equal(disabled.outcome, 'succeeded'); assert.equal((await f.packages.inspect(f.installed.reference)).reference.digest, f.installed.reference.digest);
});
test('source-changing task selections only stage a ready release and durably record the build process before launch', async t => {
  const f = await fixture(t, true), attempt = randomUUID(), buildProcess = randomUUID(); let contextTask: string | undefined, staged: boolean | undefined;
  const manager = new PluginManager({ ...f, adaVersion: '0.16.0', host: { kind: 'server', id: 'task-host', local: true }, prepareBuild: async (_plan, pending, state, _signal, _progress, context) => {
    contextTask = context?.taskId; staged = context?.stageOnly; await context?.recordProcess?.(buildProcess);
    const receipt = await readPluginData<{ processes: string[] }>(join(f.directory, 'plugins', 'owner-actions', 'task-library', attempt + '.json')); assert.ok(receipt!.processes.includes(buildProcess));
    await f.selections.ready(state.active.generation, pending.id, { proposalId: randomUUID(), release: { id: randomUUID(), hash: digest('ready') }, compositionDigest: digest('composition'), packagePath: join(f.directory, 'candidate'), handoffId: randomUUID(), namespace: 'plugins' });
  } }); t.after(() => manager.close());
  const tools = new PluginTaskLibrary(f.directory, manager, f.getTask), result = await tools.execute('owner', attempt, 'manage_ada_plugins', { action: 'enable', expectedGeneration: 0, package: f.installed.reference, grants: [] }, signal(), async () => true);
  assert.equal(result.outcome, 'succeeded'); assert.equal(contextTask, 'owner'); assert.equal(staged, true); const current = await f.selections.read(); assert.equal(current.active.generation, 0); assert.equal(current.pending?.status, 'ready'); assert.equal(current.pending?.prepared?.release.hash, digest('ready'));
  const cancelled = await tools.execute('owner', randomUUID(), 'manage_ada_plugins', { action: 'cancel-pending', expectedGeneration: 0, pendingId: current.pending!.id }, signal(), async () => true); assert.equal(cancelled.outcome, 'succeeded'); assert.equal((await f.selections.read()).pending, null);
});
test('cancelled native builds retain uncertain process ownership and restart probes cleanup without replay', async t => {
  const f = await fixture(t, true), processId = randomUUID(), attemptId = randomUUID(); let entered!: () => void, runs = 0, released = false; const started = new Promise<void>(resolve => { entered = resolve; });
  class Processes extends WindowsProcess { override async probeReleased(id: string) { assert.equal(id, processId); return released; } }
  const manager = new PluginManager({ ...f, adaVersion: '0.16.0', host: { kind: 'server', id: 'task-host', local: true }, prepareBuild: async (_plan, _pending, _state, signal, _progress, context) => {
    runs++; await context?.recordProcess?.(processId); entered(); await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Fake build cancellation')), { once: true }));
  } }); t.after(() => manager.close());
  const tools = new PluginTaskLibrary(f.directory, manager, f.getTask, new Processes()), cancellation = new AbortController();
  const operation = tools.execute('owner', attemptId, 'manage_ada_plugins', { action: 'enable', expectedGeneration: 0, package: f.installed.reference, grants: [] }, cancellation.signal, async () => true); await started; cancellation.abort();
  const result = await operation; assert.equal(result.outcome, 'uncertain'); assert.equal(result.released, false); assert.equal((await f.selections.read()).pending?.status, 'blocked');
  assert.equal((await tools.recover('owner', attemptId, 'manage_ada_plugins')).released, false); released = true; const recovered = await tools.recover('owner', attemptId, 'manage_ada_plugins'); assert.equal(recovered.released, true); assert.equal(recovered.outcome, 'failed'); assert.equal(runs, 1);
  const raw = await readFile(join(f.directory, 'plugins', 'owner-actions', 'task-library', attemptId + '.json'), 'utf8'); assert.ok(!raw.includes('"source":')); assert.equal((await readPluginData<{ processes: string[] }>(join(f.directory, 'plugins', 'owner-actions', 'task-library', attemptId + '.json')))!.processes[0], processId);
});
test('same PID with a different creation identity cannot strand a stale plugin state lock', async t => {
  const f = await fixture(t), path = join(f.directory, 'reused.lock'), token = randomUUID();
  await writeFile(path, canonical({ pid: process.pid, identity: 'previous-process-creation', token })); let executions = 0;
  await withFileLock(path, async () => { executions++; const retained = JSON.parse(await readFile(path, 'utf8')); assert.equal(retained.identity, await processStartIdentity(process.pid)); assert.notEqual(retained.token, token); }); assert.equal(executions, 1);
  const original = { pid: process.pid, identity: await processStartIdentity(process.pid), token: randomUUID() }; await writePluginData(join(f.directory, 'unrelated.json'), original);
  await writeFile(path, canonical(original)); const controller = new AbortController(); setTimeout(() => controller.abort(), 40);
  await assert.rejects(() => withFileLock(path, async () => { executions++; }, controller.signal)); assert.equal(executions, 1); assert.equal(JSON.parse(await readFile(path, 'utf8')).token, original.token);
});
