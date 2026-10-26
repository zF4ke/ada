import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PluginManifest, PluginStateSlot } from '../packages/protocol/src/plugins.ts';
import { PluginPackages, PluginSelections, digest, validateManifest, validateStoredPluginState, nextPluginState } from '../packages/plugins/src/index.ts';
import { accessPluginState, requirePluginStateCompatibility } from '../apps/server/src/plugins/state-contract.ts';
import { writePluginData } from '../apps/server/src/plugins/protected-state.ts';
import { PluginRuntime } from '../apps/server/src/plugins/runtime.ts';
import { PluginManager } from '../apps/server/src/plugins/manager.ts';
import { PluginCompositionHandoff } from '../apps/server/src/self-change/plugin-handoff.ts';
import { rollbackPluginInstallation, type PluginPreservationReview } from '../apps/desktop/src/setup/plugin-preservation.ts';

const oldSchema = { type: 'object', properties: { count: { type: 'integer' } }, required: ['count'], additionalProperties: false };
const newSchema = { type: 'object', properties: { count: { type: 'integer' }, ownerNote: { type: 'string' } }, required: ['count', 'ownerNote'], additionalProperties: false };
const oldContract: PluginStateSlot = { slot: 'settings', schemaId: 'example.state:settings/1', schema: oldSchema };
const newContract: PluginStateSlot = { slot: 'settings', schemaId: 'example.state:settings/2', schema: newSchema, compatible: [{ schemaId: oldContract.schemaId, schema: oldSchema }] };
const release = digest('state-contract-base'), target = digest('state-contract-candidate');
function manifest(version: string, state?: PluginStateSlot[]): PluginManifest {
  return validateManifest({ format: 1, id: 'example.state', name: 'State contract fixture', description: 'Local fake state fixture.', version, license: 'UNLICENSED', engines: { ada: '*', pluginApi: '*' }, hosts: ['server'], dependencies: {}, conflicts: [], after: [], grants: ['state.read', 'state.write'], files: [], contributes: {}, ...(state ? { state } : {}) });
}
async function fixture(t: test.TestContext) {
  const data = await mkdtemp(join(tmpdir(), 'ada-plugin-state-contract-'));
  const packages = new PluginPackages(data), selections = new PluginSelections(data, release);
  const runtime = new PluginRuntime({ directory: data, packages, selections });
  const manager = new PluginManager({ packages, selections, runtime, adaVersion: '0.15.11', host: { kind: 'server', id: 'fixture', local: true } });
  t.after(async () => { await manager.close(); await runtime.close(); await rm(data, { recursive: true, force: true }); });
  const old = await packages.publish(manifest('1.0.0', [oldContract]), new Map(), { kind: 'local', path: 'fixture' }, new AbortController().signal);
  const current = await packages.publish(manifest('2.0.0', [newContract]), new Map(), { kind: 'local', path: 'fixture' }, new AbortController().signal);
  const selected = (item: typeof old) => [{ package: item.reference, enabled: true, grants: item.manifest.grants, grantRevision: 1 }];
  const root = join(data, 'plugins', 'state'), path = join(root, digest(old.manifest.id), 'settings.json');
  const write = (m: PluginManifest, expectedRevision: number, value: unknown) => accessPluginState(root, m, 'settings', { expectedRevision, value, authorize: async () => {} });
  return { data, packages, selections, runtime, manager, old, current, selected, root, path, write };
}

test('state contracts validate declarations, stored identities and actual values without async validation', () => {
  assert.throws(() => manifest('1.0.0', [{ ...oldContract, schemaId: 'ada:legacy' }]), /reserved/);
  assert.throws(() => manifest('1.0.0', [oldContract, oldContract]), /duplicate/);
  assert.throws(() => manifest('1.0.0', [{ ...oldContract, schema: { $async: true, type: 'object' } }]), /synchronously/);
  assert.throws(() => manifest('1.0.0', [{ ...oldContract, compatible: [{ schemaId: oldContract.schemaId, schema: {} }] }]), /Duplicate/);
  assert.throws(() => nextPluginState(manifest('1.0.0', [oldContract]), 'settings', 0, { count: 'wrong' }), /does not match/);
  assert.throws(() => validateStoredPluginState(manifest('2.0.0', [newContract]), 'settings', { revision: 1, schemaId: oldContract.schemaId, value: { count: 'wrong' } }), /cannot read/);
  assert.throws(() => validateStoredPluginState(manifest('1.0.0', [oldContract]), 'other', { revision: 1, value: {} }), /no state contract/);
});

test('update reads compatible old state; rollback refuses newer owner state before changing selection or bytes', async t => {
  const f = await fixture(t), signal = new AbortController().signal;
  await f.manager.select(0, f.selected(f.old), signal);
  await f.write(f.old.manifest, 0, { count: 4 });
  await f.manager.select(1, f.selected(f.current), signal);
  assert.deepEqual((await accessPluginState(f.root, f.current.manifest, 'settings')).value, { count: 4 });
  const value = { count: 8, ownerNote: 'new owner facts after update' };
  const saved = await f.write(f.current.manifest, 1, value); assert.equal(saved.schemaId, newContract.schemaId);
  const before = await readFile(f.path), selection = await f.selections.read();
  await f.packages.publish(f.old.manifest, new Map(), { kind: 'local', path: 'fixture' }, signal);
  await assert.rejects(() => f.manager.select(2, f.selected(f.old), signal), /cannot read saved schema/);
  assert.deepEqual(await f.selections.read(), selection); assert.deepEqual(await readFile(f.path), before);
  await assert.rejects(() => accessPluginState(f.root, f.old.manifest, 'settings'), /cannot read/);
  await assert.rejects(() => f.write(f.old.manifest, 2, { count: 0 }), /cannot read/);
  await assert.rejects(() => f.write(f.current.manifest, 2, { count: 8 }), /does not match/);
  assert.deepEqual((await accessPluginState(f.root, f.current.manifest, 'settings')).value, value);
});

test('explicit compatible rollback retains newer schema identity and owner values without transformation', async t => {
  const f = await fixture(t), signal = new AbortController().signal;
  const compatible = await f.packages.publish(manifest('1.1.0', [{ ...oldContract, compatible: [{ schemaId: newContract.schemaId, schema: newSchema }] }]), new Map(), { kind: 'local', path: 'fixture' }, signal);
  await f.manager.select(0, f.selected(f.current), signal);
  const value = { count: 5, ownerNote: 'retain on compatible rollback' }; await f.write(f.current.manifest, 0, value);
  const before = await readFile(f.path);
  await f.packages.publish(compatible.manifest, new Map(), { kind: 'local', path: 'fixture' }, signal);
  await f.manager.select(1, f.selected(compatible), signal);
  assert.equal((await f.selections.read()).active.packages[0]!.package.version, '1.1.0');
  assert.deepEqual((await accessPluginState(f.root, compatible.manifest, 'settings')).value, value); assert.deepEqual(await readFile(f.path), before);
});

test('legacy state needs explicit schema acceptance and a declared write cannot be read by legacy code', async t => {
  const f = await fixture(t), legacy = manifest('0.1.0');
  await writePluginData(f.path, { revision: 1, value: { count: 2 } });
  await requirePluginStateCompatibility(f.data, 'plugins', legacy);
  await assert.rejects(() => requirePluginStateCompatibility(f.data, 'plugins', f.old.manifest), /ada:legacy/);
  const declared = manifest('1.0.1', [{ ...oldContract, compatible: [{ schemaId: 'ada:legacy', schema: oldSchema }] }]);
  await requirePluginStateCompatibility(f.data, 'plugins', declared); await f.write(declared, 1, { count: 3 });
  await assert.rejects(() => requirePluginStateCompatibility(f.data, 'plugins', legacy), /cannot read/);
  await assert.rejects(() => accessPluginState(f.root, declared, 'undeclared'), /no state contract/);
});

test('an existing null state file fails closed without being treated as a missing slot or overwritten', async t => {
  const f = await fixture(t); await writePluginData(f.path, null); const before = await readFile(f.path);
  await assert.rejects(() => accessPluginState(f.root, f.old.manifest, 'settings'), /invalid saved state envelope/);
  await assert.rejects(() => f.write(f.old.manifest, 0, { count: 1 }), /invalid saved state envelope/);
  await assert.rejects(() => requirePluginStateCompatibility(f.data, 'plugins', f.old.manifest), /invalid saved state envelope/);
  await assert.rejects(() => f.manager.select(0, f.selected(f.old), new AbortController().signal), /invalid saved state envelope/);
  assert.deepEqual(await readFile(f.path), before); assert.equal((await f.selections.read()).active.generation, 0);
  await rm(f.path); assert.deepEqual(await accessPluginState(f.root, f.old.manifest, 'settings'), { revision: 0, value: null });
  assert.equal((await f.write(f.old.manifest, 0, { count: 1 })).revision, 1);
});

test('release and installer rollback block incompatible old code while preserving newer state and both selection snapshots', async t => {
  const f = await fixture(t), signal = new AbortController().signal;
  await f.manager.select(0, f.selected(f.old), signal); await f.write(f.old.manifest, 0, { count: 1 });
  const previous = await f.selections.read(), pending = await f.selections.prepare(1, f.selected(f.current), 'build'), handoff = new PluginCompositionHandoff(f.data, release), id = randomUUID();
  const specification = { pendingId: pending.pending!.id, expectedGeneration: 1, desired: pending.pending!.desired, buildCompositionDigest: digest('composition') };
  await handoff.prepare({ id, target: { id: randomUUID(), hash: target }, expected: null, mode: 'adopt', reason: 'State fixture', taskId: null, createdAt: new Date().toISOString(), pluginComposition: specification });
  await handoff.select(id); await f.write(f.current.manifest, 1, { count: 9, ownerNote: 'facts survive failed recovery' });
  const state = await f.selections.read(), bytes = await readFile(f.path);
  await assert.rejects(() => handoff.prepare({ id: randomUUID(), target: { id: randomUUID(), hash: release }, expected: { id: randomUUID(), hash: target }, mode: 'restore', reason: 'Requested old code', taskId: null, createdAt: new Date().toISOString() }, { composition: { digest: digest('old-composition') } }), /cannot read/);
  assert.deepEqual(await f.selections.read(), state, 'A refused rollback must not create a pending record that revokes working dispatch.');
  await assert.rejects(() => handoff.restore(id, 'failed candidate'), /cannot read/);
  assert.deepEqual(await f.selections.read(), state);
  let movedCode = false;
  await assert.rejects(() => handoff.recover(async () => { movedCode = true; }), /cannot read/); assert.equal(movedCode, false);
  const review: PluginPreservationReview = { namespaces: [{ namespace: 'plugins', existed: true, state: previous, compatible: true, reasons: [] }], server: { sourceHash: target, compositionDigest: specification.buildCompositionDigest }, desktop: { sourceHash: null, compositionDigest: null } };
  await assert.rejects(() => rollbackPluginInstallation(f.data, review, { server: true, client: false }), /cannot read/);
  assert.deepEqual(await f.selections.read(), state); assert.deepEqual(await readFile(f.path), bytes);
});

test('direct runtime activation refuses incompatible retained state before importing any package worker', async t => {
  const f = await fixture(t), bytes = Buffer.from('export default {handlers:{read(){throw new Error("must not import")}}};');
  const old = await f.packages.publish({ ...manifest('1.0.2', [oldContract]), entries: { server: 'server.mjs' }, files: [{ path: 'server.mjs', sha256: digest(bytes), bytes: bytes.length }], contributes: { actions: [{ id: 'read', input: { type: 'object' }, handler: 'read', grants: ['state.read'], effect: 'read', purpose: 'state' }] } }, new Map([['server.mjs', bytes]]), { kind: 'local', path: 'fixture' }, new AbortController().signal);
  await f.write(f.current.manifest, 0, { count: 6, ownerNote: 'newer state before startup' });
  const pending = await f.selections.prepare(0, f.selected(old), 'runtime'); await f.selections.commit(0, pending.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
  let imports = 0;
  const runtime = new PluginRuntime({ directory: f.data, packages: f.packages, selections: f.selections, peerFactory: () => { imports++; throw new Error('must not create worker'); } });
  try {
    const execution = await runtime.action({ package: old.reference, generation: 1, grantRevision: 1, releaseDigest: release }, 'read', {}, { owner: true, commandId: randomUUID(), authorize: async () => true, signal: new AbortController().signal });
    assert.equal(execution.outcome, 'failed'); assert.match(JSON.stringify(execution.value), /cannot read saved schema/); assert.equal(imports, 0);
  } finally { await runtime.close(); }
});
