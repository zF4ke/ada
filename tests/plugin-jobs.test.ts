import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir, rename, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { PluginManifest } from '../packages/protocol/src/plugins.ts';
import { PluginPackages, PluginSelections, canonical, digest } from '../packages/plugins/src/index.ts';
import { PluginManager } from '../apps/server/src/plugins/manager.ts';
import { PluginRuntime } from '../apps/server/src/plugins/runtime.ts';
import { PluginJobs } from '../apps/server/src/plugins/jobs.ts';

async function fixture(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'ada-plugin-jobs-')); t.after(() => rm(directory, { recursive: true, force: true })); const release = digest('base');
  const content = Buffer.from('export default {handlers:{}};'), manifest: PluginManifest = { format: 1, id: 'test.jobs', version: '1.0.0', name: 'Jobs fixture', description: 'Fake build', license: 'MIT', engines: { ada: '*', pluginApi: '1' }, hosts: ['server', 'desktop'], entries: { desktop: 'entry.mjs' }, dependencies: {}, after: [], conflicts: [], grants: [], files: [{ path: 'entry.mjs', bytes: content.length, sha256: digest(content) }], contributes: {} };
  const packages = new PluginPackages(directory), installed = await packages.publish(manifest, new Map([['entry.mjs', content]]), { kind: 'bundled', release }, new AbortController().signal), selections = new PluginSelections(directory, release), runtime = new PluginRuntime({ directory, packages, selections });
  return { directory, release, packages, installed, selections, runtime };
}
test('slow build submissions acknowledge before completion, expose progress and cancel owned preparation', async t => {
  const f = await fixture(t); let entered!: () => void; const started = new Promise<void>(resolve => { entered = resolve; });
  const manager = new PluginManager({ ...f, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true }, prepareBuild: async (_plan, pending, _snapshot, signal, progress) => {
    entered(); progress({ id: pending.id, phase: 'building', detail: 'Fake build is waiting', at: new Date().toISOString() });
    await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Owned build cancelled')), { once: true }));
  } });
  await manager.initialize(); const owner = { commandId: randomUUID(), owner: true as const, signal: new AbortController().signal, authorize: async () => true };
  const submitted = await manager.submit({ kind: 'select', expectedGeneration: 0, packages: [{ package: f.installed.reference, enabled: true, grants: [], grantRevision: 1 }] }, owner); await started;
  assert.ok(submitted.operationId); const running = await manager.library(); assert.equal(running.jobs!.find(job => job.id === submitted.operationId)!.status, 'running'); assert.ok(running.progress.some(progress => progress.phase === 'building'));
  await assert.rejects(() => manager.manage({ kind: 'dismiss-job', jobId: submitted.operationId }, owner), /Cancel running/);
  await manager.manage({ kind: 'cancel-pending', expectedGeneration: 0, pendingId: running.state.pending!.id }, owner);
  const cancelled = await manager.library(); assert.equal(cancelled.state.pending, null); assert.equal(cancelled.state.active.generation, 0); assert.equal(cancelled.jobs!.find(job => job.id === submitted.operationId)!.status, 'cancelled');
  await manager.manage({ kind: 'dismiss-job', jobId: submitted.operationId }, owner); assert.equal((await manager.library()).jobs!.length, 0);
  assert.equal(JSON.parse(await readFile(join(f.selections.root, 'jobs', submitted.operationId + '.json'), 'utf8')).status, 'cancelled');
  await manager.close(); await f.runtime.close();
});
test('restart marks an unfinished accepted job interrupted without replaying it', async t => {
  const f = await fixture(t), root = join(f.selections.root, 'jobs'), id = randomUUID(); await mkdir(root, { recursive: true });
  await writeFile(join(root, id + '.json'), canonical({ format: 1, id, kind: 'select', command: { kind: 'select', expectedGeneration: 0, packages: [] }, status: 'running', ownerProcess: process.pid, acceptedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }));
  let executions = 0, interruptions = 0; const jobs = new PluginJobs(root, async () => { executions++; }, async () => { interruptions++; }); await jobs.recover();
  assert.equal(executions, 0); assert.equal(interruptions, 1); assert.equal((await jobs.list())[0]!.status, 'interrupted'); await jobs.close(); await f.runtime.close();
});

test('exact pending cancellation rejects stale identities and leaves unrelated acquisition jobs running', async t => {
  const f = await fixture(t); let buildEntered!: () => void, installEntered!: () => void, releaseInstall!: () => void, installAborted = false;
  const buildStarted = new Promise<void>(resolve => { buildEntered = resolve; }), installStarted = new Promise<void>(resolve => { installEntered = resolve; }), installation = new Promise<void>(resolve => { releaseInstall = resolve; });
  f.packages.acquire = async (_source, signal) => { installEntered(); signal.addEventListener('abort', () => { installAborted = true; }, { once: true }); await installation; return f.installed; };
  const manager = new PluginManager({ ...f, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true }, prepareBuild: async (_plan, _pending, _snapshot, signal) => { buildEntered(); await new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('Exact build cancelled')), { once: true })); } });
  const owner = { commandId: randomUUID(), owner: true as const, signal: new AbortController().signal, authorize: async () => true };
  try {
    const installed = await manager.submit({ kind: 'install', source: { kind: 'local', path: 'fixture' } }, owner); await installStarted;
    const selected = await manager.submit({ kind: 'select', expectedGeneration: 0, packages: [{ package: f.installed.reference, enabled: true, grants: [], grantRevision: 1 }] }, owner); await buildStarted;
    const pending = (await f.selections.read()).pending!;
    await assert.rejects(() => manager.manage({ kind: 'cancel-pending', expectedGeneration: 0, pendingId: randomUUID() }, owner), /changed before cancellation/);
    assert.equal((await manager.library()).jobs!.find(job => job.id === selected.operationId)!.status, 'running'); assert.equal(installAborted, false);
    await manager.manage({ kind: 'cancel-pending', expectedGeneration: 0, pendingId: pending.id }, owner);
    const state = await manager.library(); assert.equal(state.state.pending, null); assert.equal(state.jobs!.find(job => job.id === selected.operationId)!.status, 'cancelled'); assert.equal(state.jobs!.find(job => job.id === installed.operationId)!.status, 'running'); assert.equal(installAborted, false);
    const retained = JSON.parse(await readFile(join(f.selections.root, 'jobs', selected.operationId + '.json'), 'utf8')); assert.equal(retained.pendingId, pending.id);
  } finally { releaseInstall(); await manager.close(); await f.runtime.close(); }
});
test('library browsing reads metadata without rescanning executable bytes or claiming stale verification', async t => {
  const f = await fixture(t), manager = new PluginManager({ ...f, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } });
  await rename(join(f.installed.path, 'entry.mjs'), join(f.installed.path, 'removed.mjs'));
  const library = await manager.library(); assert.equal(library.installed.length, 1); assert.equal(library.installed[0]!.integrity, 'unverified');
  await assert.rejects(() => f.packages.inspect(f.installed.reference)); assert.equal((await manager.library()).installed[0]!.integrity, 'invalid');
  await manager.close(); await f.runtime.close();
});
