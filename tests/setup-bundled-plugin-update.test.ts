import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { canonical, digest, samePlugin } from '../packages/plugins/src/identity.ts';
import { PluginPackages } from '../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../packages/plugins/src/state.ts';
import { validateManifest } from '../packages/plugins/src/manifest.ts';
import type { PluginManifest } from '../packages/protocol/src/plugins.ts';
import { inspectPluginPreservation, requirePluginPreservation, commitPluginInstallation, rollbackPluginInstallation } from '../apps/desktop/src/setup/plugin-preservation.ts';
import { inspectSourceUpdate, requirePreservedSource } from '../apps/desktop/src/setup/source-preservation.ts';
import { installAda } from '../apps/desktop/src/setup/install.ts';
import { installJournals } from '../apps/desktop/src/setup/install-recovery.ts';
import { writeInstallation } from '../apps/desktop/src/installation.ts';

const oldRelease = 'a'.repeat(64), newRelease = 'b'.repeat(64);
type Options = { local?: boolean; disabled?: boolean; compiledOnly?: boolean; missingCompiled?: boolean; version?: string; change?: (manifest: PluginManifest) => void };
async function fixture(run: (value: Awaited<ReturnType<typeof prepare>>) => Promise<void>, options: Options = {}) {
  const root = await mkdtemp(join(tmpdir(), 'Ada reviewed bundled update '));
  try { await run(await prepare(root, options)); }
  finally { assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
async function prepare(root: string, options: Options) {
  const source = join(root, 'source'), data = join(root, 'data'), folder = join(source, 'resources/server/plugins/fixture');
  await mkdir(folder, { recursive: true }); await mkdir(join(source, 'resources/app'), { recursive: true });
  function manifest(version: string, text: string) { return validateManifest({ format: 1, id: 'example.reviewed', version, name: 'Example bundled app', description: 'Isolated reviewed update fixture.', license: 'MIT',
    engines: { ada: '*', pluginApi: '*' }, hosts: ['server', 'desktop'], entries: { desktop: 'desktop.js' }, dependencies: {}, conflicts: [], after: [], grants: ['network.fixture'],
    files: [{ path: 'desktop.js', bytes: Buffer.byteLength(text), sha256: digest(text) }], contributes: {} }); }
  const oldText = 'export const fixture = 1;', nextText = 'export const fixture = 2;', old = manifest('1.0.0', oldText), next = manifest(options.version ?? '1.1.0', nextText);
  options.change?.(next); validateManifest(next);
  const reference = { id: next.id, version: next.version, digest: digest(canonical(next)) };
  await writeFile(join(folder, 'ada-plugin.json'), canonical(next)); await writeFile(join(folder, 'desktop.js'), nextText);
  const body = { format: 1, upstream: { commit: 'a'.repeat(40), sourceHash: oldRelease }, packages: [reference], ...(options.compiledOnly ? { compiledInputs: [reference] } : {}), order: [reference.id], patches: [], dependencyLockDigest: oldRelease, generatedSourceDigest: oldRelease, pluginApi: 1, clientContract: 'v1', serverContract: 'v1' };
  const metadata = { build: { sourceHash: newRelease, version: '0.16.18' }, composition: { ...body, digest: digest(canonical(body)) }, availableCompiledRefs: options.missingCompiled ? [] : [reference] };
  for (const path of ['resources/server/runtime.json', 'resources/app/desktop.json']) await writeFile(join(source, path), canonical(metadata));
  await writeFile(join(source, 'resources/server/builtin-inventory.json'), canonical({ format: 1, releaseDigest: newRelease, packages: [{ path: 'plugins/fixture', digest: reference.digest, ...(options.compiledOnly ? { role: 'compiled-only' } : {}) }] }));
  const before = new Map();
  for (const namespace of ['plugins', 'desktop-plugins'] as const) {
    const store = new PluginPackages(data, { namespace }), installed = await store.publish(old, new Map([['desktop.js', Buffer.from(oldText)]]), options.local ? { kind: 'local', path: folder } : { kind: 'bundled', release: oldRelease }, new AbortController().signal);
    before.set(namespace, await new PluginSelections(data, oldRelease, namespace).initializeIfAbsent([{ package: installed.reference, enabled: !options.disabled, grants: ['network.fixture'], grantRevision: 7 }]));
  }
  return { source, data, folder, old, next, reference, before };
}

test('reviewed bundled updates stage exact packages, preserve both namespaces and roll back exact permissions', () => fixture(async f => {
  const review = await inspectPluginPreservation(f.source, f.data);
  assert.ok(review!.namespaces.every(item => item.compatible && item.bundledUpdates?.length === 1));
  for (const item of review!.namespaces) {
    assert.deepEqual(item.bundledUpdates![0]!.from, item.state.active.packages[0]!.package);
    assert.deepEqual(item.bundledUpdates![0]!.source, { kind: 'bundled', release: newRelease });
  }
  await assert.rejects(new PluginPackages(f.data).inspect(f.reference), /ENOENT/);
  const sourceReview = await inspectSourceUpdate(f.source, f.data);
  await assert.rejects(requirePreservedSource(f.source, f.data), /Review Setup again/);
  await requirePreservedSource(f.source, f.data, { mode: 'preserve', reviewed: sourceReview });
  await commitPluginInstallation(f.source, f.data, review, { client: true, server: true });
  for (const item of review!.namespaces) {
    const state = await new PluginSelections(f.data, newRelease, item.namespace).read();
    assert.deepEqual(state.active.packages, item.state.active.packages.map(p => ({ ...p, package: f.reference })));
    assert.deepEqual(state.previous, item.state.active);
    assert.equal((await new PluginPackages(f.data, { namespace: item.namespace }).inspect(f.reference)).receipt.origin.kind, 'bundled');
  }
  await rollbackPluginInstallation(f.data, review, { client: true, server: true });
  for (const item of review!.namespaces) assert.deepEqual((await new PluginSelections(f.data, oldRelease, item.namespace).read()).active.packages, item.state.active.packages);
  await rollbackPluginInstallation(f.data, review, { client: true, server: true });
  await new PluginPackages(f.data).inspect(f.reference);
}));

test('a disabled selected bundle stays disabled and no unselected package is added', () => fixture(async f => {
  const state = new PluginSelections(f.data, oldRelease, 'desktop-plugins');
  await state.restoreExact({ ...(await state.read()).active, packages: [] }, 1);
  const review = await inspectPluginPreservation(f.source, f.data);
  assert.equal(review!.namespaces.find(n => n.namespace === 'desktop-plugins')!.bundledUpdates, undefined);
  await commitPluginInstallation(f.source, f.data, review, { client: true, server: true });
  const selected = (await new PluginSelections(f.data, newRelease).read()).active.packages;
  assert.equal(selected.length, 1); assert.equal(selected[0]!.enabled, false); assert.equal(selected[0]!.grantRevision, 7);
  assert.deepEqual((await state.read()).active.packages, []);
}, { disabled: true }));

for (const [name, options] of [
  ['local origin', { local: true }], ['same version with different digest', { version: '1.0.0' }],
  ['compiled-only input', { compiledOnly: true }], ['new grants', { change: (m: PluginManifest) => { m.grants.push('network.extra'); } }],
  ['new declared network access', { change: (m: PluginManifest) => { m.network = { origins: ['https://public.fixture.test'], credentialEndpoints: [] }; } }],
  ['source patch', { change: (m: PluginManifest) => { m.contributes.patches = [{ id: 'patch', path: 'desktop.js', inputs: [{ path: 'apps/fixture.ts', sha256: null }] }]; } }],
] as const) test(`${name} cannot silently replace the selected exact bundle`, () => fixture(async f => {
  const review = await inspectPluginPreservation(f.source, f.data);
  assert.ok(review!.namespaces.every(item => !item.compatible && !item.bundledUpdates?.length));
  await assert.rejects(commitPluginInstallation(f.source, f.data, review, { client: true, server: true }), /cannot preserve/);
  for (const item of review!.namespaces) assert.deepEqual(await new PluginSelections(f.data, oldRelease, item.namespace).read(), item.state);
}, options));

test('new package dependencies and missing exact compiled output block adoption', async () => {
  for (const options of [{ change: (m: PluginManifest) => { m.dependencies = { 'example.missing': '^1.0.0' }; } }, { missingCompiled: true }]) await fixture(async f => {
    const review = await inspectPluginPreservation(f.source, f.data);
    assert.ok(review!.namespaces.every(item => !item.compatible));
    await assert.rejects(commitPluginInstallation(f.source, f.data, review, { client: true, server: true }), /cannot preserve/);
    assert.equal(samePlugin((await new PluginSelections(f.data, oldRelease).read()).active.packages[0]!.package, f.reference), false);
  }, options);
});

test('retained state unreadable by the candidate is preserved and blocks review', () => fixture(async f => {
  const path = join(f.data, 'plugins/state', digest(f.old.id), 'settings.json');
  await mkdir(dirname(path), { recursive: true }); await writeFile(path, JSON.stringify({ revision: 1, value: { setting: 'owner fixture' } }));
  const bytes = await readFile(path);
  await assert.rejects(inspectPluginPreservation(f.source, f.data), /cannot read saved schema/);
  assert.deepEqual(await readFile(path), bytes);
}, { change: m => { m.state = [{ slot: 'settings', schemaId: 'fixture.settings/2', schema: { type: 'string' } }]; } }));

test('last-minute pending selection and changed incoming bytes stop before any selection CAS', () => fixture(async f => {
  const review = await inspectPluginPreservation(f.source, f.data), selections = new PluginSelections(f.data, oldRelease);
  const pending = await selections.prepare(1, (await selections.read()).active.packages, 'runtime');
  await assert.rejects(requirePluginPreservation(f.source, f.data, review, { client: true, server: true }), /changed during Setup/);
  assert.deepEqual(await selections.read(), pending);
  await selections.cancel(1, pending.pending!.id);
  const fresh = await inspectPluginPreservation(f.source, f.data);
  await writeFile(join(f.folder, 'desktop.js'), 'Changed after review');
  await assert.rejects(commitPluginInstallation(f.source, f.data, fresh, { client: true, server: true }));
  assert.deepEqual((await selections.read()).active.packages, fresh!.namespaces[0]!.state.active.packages);
}));

test('a change after immutable staging leaves incoming bytes inactive and owner pending work intact', () => fixture(async f => {
  const review = await inspectPluginPreservation(f.source, f.data), original = PluginPackages.prototype.publish;
  let changed = false;
  PluginPackages.prototype.publish = async function (...args) {
    const result = await original.apply(this, args);
    if (!changed && samePlugin(result.reference, f.reference)) {
      changed = true; const selections = new PluginSelections(f.data, oldRelease), current = await selections.read();
      await selections.prepare(current.active.generation, current.active.packages, 'runtime');
    }
    return result;
  };
  try { await assert.rejects(commitPluginInstallation(f.source, f.data, review, { client: true, server: true }), /changed during Setup/); }
  finally { PluginPackages.prototype.publish = original; }
  const state = await new PluginSelections(f.data, oldRelease).read();
  assert.ok(state.pending); assert.equal(state.active.generation, 1); assert.deepEqual(state.active.packages, review!.namespaces[0]!.state.active.packages);
  await new PluginPackages(f.data).inspect(f.reference);
}));

for (const where of ['after-plugin-plugins', 'after-plugin-desktop-plugins']) test(`the install journal restores exact bundled selections after failure ${where}`, () => fixture(async f => {
  for (const home of [f.source, join(f.data, 'app')]) {
    await mkdir(join(home, 'resources/server'), { recursive: true }); await mkdir(join(home, 'resources/app'), { recursive: true });
    await writeFile(join(home, 'Ada.exe'), home === f.source ? 'Fixture candidate, never executed.' : 'Fixture previous, never executed.');
    await writeFile(join(home, 'resources/server/main.cjs'), 'Fixture server, never executed.');
    await writeFile(join(home, 'resources/server/node.exe'), 'Fixture node, never executed.');
  }
  await writeInstallation(f.data, { version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false } });
  await writeFile(join(f.data, 'fixture-owner-note.txt'), 'Retained fixture note.');
  const reviewed = await inspectSourceUpdate(f.source, f.data);
  await assert.rejects(installAda(f.source, f.data, () => {}, { client: true, server: true }, { mode: 'preserve', reviewed }, {
    worker: false, runningDesktop: async () => false, stop: async () => {}, verify: async () => {}, restart: async () => {},
    point: async name => { if (name === where) throw new Error('Fixture failure after package CAS'); },
  }), /Fixture failure after package CAS/);
  assert.equal((await installJournals(f.data))[0]!.phase, 'restored');
  for (const [namespace, before] of f.before) {
    const state = await new PluginSelections(f.data, oldRelease, namespace).read();
    assert.deepEqual(state.active.packages, before.active.packages); assert.equal(state.pending, null);
    await new PluginPackages(f.data, { namespace }).inspect(f.reference);
  }
  assert.equal(await readFile(join(f.data, 'app/Ada.exe'), 'utf8'), 'Fixture previous, never executed.');
  assert.equal(await readFile(join(f.data, 'fixture-owner-note.txt'), 'utf8'), 'Retained fixture note.');
}));
