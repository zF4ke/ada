import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, cp, rm, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { PluginPackages } from '../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../packages/plugins/src/state.ts';
import { canonical, digest } from '../packages/plugins/src/identity.ts';
import { validateManifest } from '../packages/plugins/src/manifest.ts';
import { resolvePlugins } from '../packages/plugins/src/resolution.ts';
import { incomingCompiledInputs, retainedCompiledInputs } from '../apps/server/src/self-change/compiled-inputs.ts';
import { PluginCompositionAssembler, compositionGit } from '../apps/server/src/self-change/plugin-composition.ts';
import { requireIntegratedSource } from '../apps/server/src/self-change/release-source.ts';
import type { PluginInstalled } from '../packages/protocol/src/plugins.ts';

const signal = new AbortController().signal, release = digest('incoming-release');
async function fixture(t: test.TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'ada-incoming-compiled-')); t.after(() => rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const data = join(root, 'home'), host = join(root, 'incoming/resources/plugin-host');
  await mkdir(join(data, 'app/resources/app'), { recursive: true }); await mkdir(host, { recursive: true });
  await writeFile(join(data, 'app/resources/app/desktop.json'), canonical({ build: { version: '0.15.11', sourceHash: digest('legacy-client') } }));
  const store = new PluginPackages(data, { namespace: 'desktop-plugins' });
  async function publish(id: string, version = '1.0.0', mixed = false) {
    const files = new Map([['desktop.js', Buffer.from('export default function View() {}')], ['replacement.ts', Buffer.from('export const behavior="must not apply";\n')]]);
    const manifest = validateManifest({ format: 1, id, version, name: id, description: 'Incoming compiled fixture', license: 'MIT', enabledByDefault: true, engines: { ada: '*', pluginApi: '*' }, hosts: ['server', 'desktop'], entries: { desktop: 'desktop.js' }, dependencies: {}, conflicts: [], after: [], grants: [], files: [...files].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: digest(bytes) })), contributes: { patches: mixed ? [{ id: 'core', kind: 'overlay', path: 'replacement.ts', inputs: [{ path: 'apps/server/core.ts', sha256: digest('export const behavior="legacy";\n') }], outputs: [{ path: 'apps/server/core.ts', sha256: digest(files.get('replacement.ts')!) }] }] : [] } });
    return store.publish(manifest, files, { kind: 'bundled', release }, signal);
  }
  async function inventory(packages: PluginInstalled[]) {
    for (const item of packages) await cp(item.path, join(host, 'plugins', item.reference.id), { recursive: true });
    await writeFile(join(host, 'runtime.json'), canonical({ build: { sourceHash: release }, availableCompiledRefs: packages.map(item => item.reference) }));
    await writeFile(join(host, 'builtin-inventory.json'), canonical({ format: 1, releaseDigest: release, packages: packages.map(item => ({ path: 'plugins/' + item.reference.id, digest: item.reference.digest })) }));
  }
  return { root, data, host, store, publish, inventory };
}

test('a legacy client-only candidate retains incoming Calendar and Discord registry bytes as build-only inputs', async t => {
  const f = await fixture(t), calendar = await f.publish('ada.google-calendar', '1.0.0', true), discord = await f.publish('ada.discord'); await f.inventory([calendar, discord]);
  const retained = await retainedCompiledInputs(f.data, 'desktop-plugins', [], signal, true); assert.deepEqual(retained, []);
  const inputs = await incomingCompiledInputs(f.data, 'desktop-plugins', [], retained, f.host, signal); assert.deepEqual(inputs.map(item => item.reference), [calendar.reference, discord.reference]);
  const repository = join(f.root, 'source'); await mkdir(join(repository, 'apps/server'), { recursive: true });
  const core = 'export const behavior="legacy";\n'; await writeFile(join(repository, 'apps/server/core.ts'), core); await writeFile(join(repository, 'package-lock.json'), '{"lockfileVersion":3}\n');
  await compositionGit(repository, ['init'], signal); await compositionGit(repository, ['add', '--all'], signal); await compositionGit(repository, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'Initial'], signal);
  const commit = (await compositionGit(repository, ['rev-parse', 'HEAD'], signal)).trim();
  const assembly = await new PluginCompositionAssembler(f.data, f.store).assemble({ repository, candidate: join(f.data, 'candidate'), upstreamCommit: commit, baselineCommit: commit, plan: resolvePlugins([], [], '0.16.0'), compiledInputs: inputs, clientContract: 'v1', serverContract: 'v1' }, signal);
  assert.deepEqual(assembly.composition.compiledInputs, inputs.map(item => item.reference)); assert.deepEqual(assembly.composition.patches, []); assert.equal(await readFile(join(assembly.candidate, 'apps/server/core.ts'), 'utf8'), core);
  const locked = JSON.parse(await readFile(join(assembly.candidate, 'resources/plugin-inputs.json'), 'utf8')); assert.ok(locked.packages.every((item: { role: string }) => item.role === 'compiled-only'));
  const { buildPluginPackages } = await import(pathToFileURL(resolve('scripts/build-plugins.mjs')).href), previous = process.cwd();
  let built: { availableCompiledRefs: unknown[] }; try { process.chdir(assembly.candidate); built = await buildPluginPackages({ sourceHash: release }); } finally { process.chdir(previous); }
  assert.deepEqual(built!.availableCompiledRefs, [calendar.reference, discord.reference], 'The compiled registry can match a later companion server selecting these exact incoming packages.');
  for (const namespace of ['plugins', 'desktop-plugins'] as const) { assert.deepEqual((await new PluginSelections(f.data, release, namespace).read()).active.packages, []); assert.equal(await lstat(join(f.data, namespace, 'selection.json')).catch(() => null), null); }
});

test('incoming compiled inputs preserve retained and explicit package identities', async t => {
  const f = await fixture(t), old = await f.publish('fixture.retained'), incoming = await f.publish('fixture.retained', '2.0.0'), explicit = await f.publish('fixture.explicit'), extra = await f.publish('fixture.extra'); await f.inventory([incoming, explicit, extra]);
  const inputs = await incomingCompiledInputs(f.data, 'desktop-plugins', [{ package: explicit.reference, enabled: true, grants: [], grantRevision: 1 }], [old], f.host, signal);
  assert.deepEqual(inputs.map(item => item.reference), [old.reference, extra.reference]);
});

test('packaging validates incoming compiled-only inputs when the old client has no registry refs', async t => {
  const f = await fixture(t), calendar = await f.publish('ada.google-calendar'), discord = await f.publish('ada.discord');
  await f.inventory([calendar, discord]);
  const palette = await f.store.publish(validateManifest({ format: 1, id: 'fixture.palette', version: '1.0.0', name: 'Retained palette', description: 'Retained data-only palette', license: 'MIT', engines: { ada: '*', pluginApi: '*' }, hosts: ['desktop'], dependencies: {}, conflicts: [], after: [], grants: [], files: [], contributes: { themes: [{ id: 'palette', name: 'Palette', appearance: 'dark', tokens: { '--action-fill': '#cbbbe5' } }] } }), new Map(), { kind: 'local', path: f.root }, signal);
  const desired = [{ package: palette.reference, enabled: true, grants: [], grantRevision: 1 }], selections = new PluginSelections(f.data, release, 'desktop-plugins');
  const initial = await selections.initializeIfAbsent(desired), state = await selections.prepare(initial.active.generation, desired, 'build');
  const inputs = await incomingCompiledInputs(f.data, 'desktop-plugins', desired, [], f.host, signal);
  const repository = join(f.root, 'source'); await mkdir(repository);
  await writeFile(join(repository, 'package-lock.json'), '{"lockfileVersion":3}\n');
  await compositionGit(repository, ['init'], signal); await compositionGit(repository, ['add', '--all'], signal); await compositionGit(repository, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'Initial'], signal);
  const commit = (await compositionGit(repository, ['rev-parse', 'HEAD'], signal)).trim();
  const assembly = await new PluginCompositionAssembler(f.data, f.store).assemble({ repository, candidate: join(f.data, 'candidate'), upstreamCommit: commit, baselineCommit: commit, plan: resolvePlugins(desired, [palette], '0.16.0'), compiledInputs: inputs, clientContract: 'v1', serverContract: 'v1' }, signal);
  const metadata = { build: { sourceHash: release }, composition: assembly.composition, availableCompiledRefs: inputs.map(item => item.reference) };
  const inventory = { format: 1, releaseDigest: release, packages: inputs.map(item => ({ path: 'plugins/' + item.reference.id, digest: item.reference.digest, role: 'compiled-only' })) };
  await writeFile(join(f.host, 'runtime.json'), canonical(metadata)); await writeFile(join(f.host, 'builtin-inventory.json'), canonical(inventory));
  const keys = ['ADA_COMPOSITION_BUILD', 'ADA_COMPOSITION_NAMESPACE', 'ADA_COMPOSITION_INCOMING_HOST'] as const;
  const previous = keys.map(key => process.env[key]);
  t.after(() => { keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; }); });
  process.env.ADA_COMPOSITION_BUILD = state.pending!.id; process.env.ADA_COMPOSITION_NAMESPACE = 'desktop-plugins'; process.env.ADA_COMPOSITION_INCOMING_HOST = f.host;
  assert.deepEqual(await requireIntegratedSource(assembly.candidate, f.data), []);
  delete process.env.ADA_COMPOSITION_INCOMING_HOST;
  await assert.rejects(requireIntegratedSource(assembly.candidate, f.data), /pending composition source or exact packages changed/);
  process.env.ADA_COMPOSITION_INCOMING_HOST = f.host;
  const entry = join(f.host, 'plugins', calendar.reference.id, 'desktop.js'), original = await readFile(entry);
  await writeFile(entry, 'changed');
  await assert.rejects(requireIntegratedSource(assembly.candidate, f.data), /inventory|changed|integrity|digest/i);
  await writeFile(entry, original);
  await writeFile(join(f.host, 'builtin-inventory.json'), canonical({ ...inventory, packages: [] }));
  await assert.rejects(requireIntegratedSource(assembly.candidate, f.data), /missing from its package inventory/);
  await writeFile(join(f.host, 'builtin-inventory.json'), canonical(inventory));
  await writeFile(join(f.host, 'runtime.json'), canonical({ ...metadata, availableCompiledRefs: [] }));
  await assert.rejects(requireIntegratedSource(assembly.candidate, f.data), /pending composition source or exact packages changed/);
  assert.deepEqual((await selections.read()).active, initial.active);
  assert.deepEqual((await new PluginSelections(f.data, release, 'plugins').read()).active.packages, []);
});

test('incoming compiled input acquisition rejects changed bytes, missing refs and unsafe inventory paths', async t => {
  const f = await fixture(t), item = await f.publish('fixture.incoming'); await f.inventory([item]);
  await writeFile(join(f.host, 'plugins', item.reference.id, 'desktop.js'), 'changed');
  await assert.rejects(incomingCompiledInputs(f.data, 'desktop-plugins', [], [], f.host, signal), /inventory|changed|integrity|digest/i);
  await writeFile(join(f.host, 'builtin-inventory.json'), canonical({ format: 1, releaseDigest: release, packages: [] }));
  await assert.rejects(incomingCompiledInputs(f.data, 'desktop-plugins', [], [], f.host, signal), /missing from its package inventory/);
  await writeFile(join(f.host, 'builtin-inventory.json'), canonical({ format: 1, releaseDigest: release, packages: [{ path: '../escape', digest: item.reference.digest }] }));
  await assert.rejects(incomingCompiledInputs(f.data, 'desktop-plugins', [], [], f.host, signal), /path|forbidden/i);
});
