import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { PluginManifest, PluginRef, RuntimePluginSelection } from '../packages/protocol/src/plugins.ts';
import { PluginPackages, PluginSelections, digest, encodeArchive, sealBuildComposition } from '../packages/plugins/src/index.ts';
import { PluginRuntime } from '../apps/server/src/plugins/runtime.ts';
import { PluginManager } from '../apps/server/src/plugins/manager.ts';

async function fixture(t: test.TestContext, patch = true) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada staged plugin uninstall ')); t.after(() => rm(directory, { recursive: true, force: true }));
  const release = digest('base'), bytes = Buffer.from('replacement code');
  const manifest: PluginManifest = { format: 1, id: 'test.uninstall', version: '1.0.0', name: 'Uninstall fixture', description: 'Retained rollback bytes', license: 'MIT', engines: { ada: '*', pluginApi: '1' }, hosts: ['server'], dependencies: {}, conflicts: [], after: [], grants: [], files: [{ path: 'replacement.txt', bytes: bytes.length, sha256: digest(bytes) }], contributes: patch ? { patches: [{ id: 'change', path: 'replacement.txt', kind: 'overlay', inputs: [{ path: 'core.txt', sha256: digest('upstream') }], outputs: [{ path: 'core.txt', sha256: digest(bytes) }] }] } : {} };
  const packages = new PluginPackages(directory), installed = await packages.publish(manifest, new Map([['replacement.txt', bytes]]), { kind: 'bundled', release }, new AbortController().signal);
  const composition = sealBuildComposition({ format: 1, upstream: { commit: 'a'.repeat(40), sourceHash: release }, packages: [installed.reference], order: [manifest.id], patches: (manifest.contributes.patches ?? []).map(patch => ({ package: installed.reference, patch })), dependencyLockDigest: digest('lock'), generatedSourceDigest: release, pluginApi: 1, clientContract: 'fixture', serverContract: 'fixture' });
  const selections = new PluginSelections(directory, release); await selections.initializeIfAbsent([{ package: installed.reference, enabled: true, grants: [], grantRevision: 1 }], composition.digest);
  const owner = { owner: true as const, commandId: randomUUID(), signal: new AbortController().signal, authorize: async () => true };
  const open = () => {
    const store = new PluginPackages(directory), state = new PluginSelections(directory, release), runtime = new PluginRuntime({ directory, packages: store, selections: state });
    const manager = new PluginManager({ packages: store, selections: state, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'fixture', local: true }, buildComposition: composition, prepareBuild: async (_plan, pending, snapshot) => {
      await state.ready(snapshot.active.generation, pending.id, { proposalId: randomUUID(), release: { id: randomUUID(), hash: digest('without-patch') }, compositionDigest: digest('composition-without-patch'), packagePath: join(directory, 'candidate'), handoffId: randomUUID(), namespace: 'plugins' });
    } });
    return { manager, state, store, async close() { await manager.close(); await runtime.close(); } };
  };
  return { directory, release, installed, bytes, manifest, owner, open };
}
const contains = (references: PluginRef[] | undefined, reference: PluginRef) => references?.some(item => item.digest === reference.digest) ?? false;

test('source patch uninstall survives restart, hides only after adoption and restores visible rollback bytes', async t => {
  const f = await fixture(t); let session = f.open(); let original: RuntimePluginSelection;
  try {
    original = (await session.state.read()).active;
    await session.manager.manage({ kind: 'uninstall', package: f.installed.reference, expectedGeneration: original.generation }, f.owner);
    const staged = await session.manager.library(); assert.equal(staged.state.pending?.status, 'ready'); assert.deepEqual(staged.state.pending?.removals, [f.installed.reference]); assert.ok(staged.installed.some(item => item.reference.digest === f.installed.reference.digest));
    assert.equal(staged.state.active.generation, original.generation); assert.equal((await session.store.metadata(f.installed.reference)).receipt.removedAt, undefined);
    await session.close(); session = f.open(); const retained = await session.state.read(); assert.deepEqual(retained.pending?.removals, [f.installed.reference]);
    const adopted = await session.state.commit(retained.active.generation, retained.pending!.id, { releaseDigest: retained.pending!.prepared!.release.hash, buildCompositionDigest: retained.pending!.prepared!.compositionDigest });
    assert.ok(contains(adopted.active.uninstalled, f.installed.reference)); assert.ok(!(await session.manager.library()).installed.some(item => item.reference.digest === f.installed.reference.digest));
    assert.deepEqual(await readFile(join(f.installed.path, 'replacement.txt')), f.bytes); assert.ok(contains(await session.state.protectedPackages(), f.installed.reference));
    const protectedRefs = await session.state.protectedPackages(); await assert.rejects(() => session.store.remove(f.installed.reference, protectedRefs), /protects this package/);
    await session.close(); session = f.open(); assert.ok(!(await session.manager.library()).installed.some(item => item.reference.digest === f.installed.reference.digest));
    const beforeRestore = await session.state.read(); await session.state.restoreExact(original, beforeRestore.active.generation);
    assert.ok((await session.manager.library()).installed.some(item => item.reference.digest === f.installed.reference.digest)); assert.equal(contains((await session.state.read()).active.uninstalled, f.installed.reference), false);
    assert.deepEqual(await readFile(join(f.installed.path, 'replacement.txt')), f.bytes);
  } finally { await session.close(); }
});

test('cancelling a staged uninstall preserves installation and explicit reinstall clears an adopted inventory marker', async t => {
  const f = await fixture(t), session = f.open();
  try {
    const original = (await session.state.read()).active;
    await session.manager.manage({ kind: 'uninstall', package: f.installed.reference, expectedGeneration: original.generation }, f.owner); let state = await session.state.read();
    await assert.rejects(() => session.state.markInstalled(f.installed.reference), /Cancel the pending uninstall/);
    await session.manager.manage({ kind: 'cancel-pending', expectedGeneration: original.generation, pendingId: state.pending!.id }, f.owner);
    assert.ok((await session.manager.library()).installed.some(item => item.reference.digest === f.installed.reference.digest)); assert.equal((await session.state.read()).active.generation, original.generation);
    await session.manager.manage({ kind: 'uninstall', package: f.installed.reference, expectedGeneration: original.generation }, f.owner); state = await session.state.read();
    await session.state.commit(original.generation, state.pending!.id, { releaseDigest: state.pending!.prepared!.release.hash, buildCompositionDigest: state.pending!.prepared!.compositionDigest });
    const archive = encodeArchive(f.manifest, new Map([['replacement.txt', f.bytes]]));
    await session.manager.manage({ kind: 'install', source: { kind: 'bundle', base64: archive.toString('base64'), sha256: digest(archive) } }, f.owner);
    assert.ok((await session.manager.library()).installed.some(item => item.reference.digest === f.installed.reference.digest)); assert.equal((await session.state.read()).active.packages.length, 0);
  } finally { await session.close(); }
});

test('uninstall rejects implicit dependent disabling and confirms one atomic disable-and-uninstall selection', async t => {
  const f = await fixture(t, false), session = f.open();
  try {
    const dependentManifest: PluginManifest = { ...f.manifest, id: 'test.dependent', dependencies: { [f.manifest.id]: '^1.0.0' } };
    const dependent = await session.store.publish(dependentManifest, new Map([['replacement.txt', f.bytes]]), { kind: 'bundled', release: f.release }, f.owner.signal);
    let state = await session.state.read(); await session.manager.select(state.active.generation, [...state.active.packages, { package: dependent.reference, enabled: true, grants: [], grantRevision: 1 }], f.owner.signal); state = await session.state.read();
    const before = state.active.generation;
    await assert.rejects(() => session.manager.manage({ kind: 'uninstall', package: f.installed.reference, expectedGeneration: before }, f.owner), /requires enabled/);
    assert.equal((await session.state.read()).pending, null); assert.equal((await session.state.read()).active.generation, before);
    await session.manager.manage({ kind: 'uninstall', package: f.installed.reference, expectedGeneration: before, disableDependents: true }, f.owner);
    const current = await session.manager.library(); assert.equal(current.state.active.generation, before + 1); assert.equal(current.state.pending, null); assert.ok(!current.state.active.packages.some(item => item.package.id === f.manifest.id));
    assert.equal(current.state.active.packages.find(item => item.package.id === dependentManifest.id)!.enabled, false); assert.ok(current.installed.some(item => item.reference.digest === dependent.reference.digest)); assert.ok(!current.installed.some(item => item.reference.digest === f.installed.reference.digest));
  } finally { await session.close(); }
});
