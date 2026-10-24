import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import type { Persistence } from '../apps/server/src/persistence.ts';
import type { PluginManifest } from '../packages/protocol/src/plugins.ts';
import { buildIdentity } from '../apps/server/src/build-identity.ts';
import { canonical, digest, PluginPackages, sealBuildComposition } from '../packages/plugins/src/index.ts';
import { createPluginServices } from '../apps/server/src/plugin-services.ts';

async function fixture(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'ada-plugin-recovery-')), artifact = join(directory, 'artifact'); t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.from('export default {handlers:{}};'), manifest: PluginManifest = { format: 1, id: 'test.bundled', version: '1.0.0', name: 'Bundled fixture', description: 'Metadata bootstrap fixture', license: 'MIT', enabledByDefault: true, engines: { ada: '*', pluginApi: '1' }, hosts: ['server'], entries: { server: 'entry.mjs' }, dependencies: {}, conflicts: [], after: [], grants: [], files: [{ path: 'entry.mjs', bytes: bytes.length, sha256: digest(bytes) }], contributes: {} };
  const reference = { id: manifest.id, version: manifest.version, digest: digest(canonical(manifest)) }, root = join(artifact, 'plugins', manifest.id); await mkdir(root, { recursive: true }); await writeFile(join(root, 'entry.mjs'), bytes); await writeFile(join(root, 'ada-plugin.json'), canonical(manifest));
  const composition = sealBuildComposition({ format: 1, upstream: { commit: buildIdentity.commit ?? 'a'.repeat(40), sourceHash: buildIdentity.sourceHash }, packages: [reference], order: [reference.id], patches: [], dependencyLockDigest: digest('lock'), generatedSourceDigest: buildIdentity.sourceHash, pluginApi: 1, clientContract: 'fixture', serverContract: 'fixture' });
  await writeFile(join(artifact, 'runtime.json'), canonical({ protocol: 1, schema: 1, build: buildIdentity, composition, availableCompiledRefs: [] }));
  await writeFile(join(artifact, 'builtin-inventory.json'), canonical({ format: 1, releaseDigest: buildIdentity.sourceHash, packages: [{ path: 'plugins/' + manifest.id, digest: reference.digest }] }));
  const persistence = new Proxy({} as Persistence, { get() { throw new Error('Metadata boot must not access owner persistence or accounts.'); } });
  return { directory, artifact, reference, bytes, manifest, persistence, options: { instanceId: randomUUID(), runtimeRoot: artifact } };
}
test('normal startup preserves a recovery library for corrupt enabled plugins and disable permits clean restart', async t => {
  const f = await fixture(t), first = await createPluginServices(f.persistence, f.directory, f.options), thirdManifest = { ...f.manifest, id: 'test.third-party', enabledByDefault: false };
  const third = await first.packages.publish(thirdManifest, new Map([['entry.mjs', f.bytes]]), { kind: 'local', path: 'fixture' }, new AbortController().signal);
  const current = (await first.selections.read()).active;
  await first.manager.select(current.generation, [...current.packages, { package: third.reference, enabled: true, grants: [], grantRevision: 1 }], new AbortController().signal); await first.close();
  await writeFile(join(third.path, 'entry.mjs'), 'broken executable');
  const recovery = await createPluginServices(f.persistence, f.directory, f.options), library = await recovery.manager.library(); assert.ok(library.recovery?.dispatchSuspended); assert.equal((await recovery.plugins.catalog()).tools.length, 0);
  const desired = library.state.active.packages.map(item => item.package.id === third.reference.id ? { ...item, enabled: false } : item);
  await recovery.manager.select(library.state.active.generation, desired, new AbortController().signal); assert.equal((await recovery.manager.library()).recovery, undefined); await recovery.close();
  const restarted = await createPluginServices(f.persistence, f.directory, f.options); assert.equal((await restarted.manager.library()).recovery, undefined); await restarted.close();
});
test('verified bundled inputs quarantine and repair an identical corrupted cached package', async t => {
  const f = await fixture(t), store = new PluginPackages(f.directory), cached = await store.publish(f.manifest, new Map([['entry.mjs', f.bytes]]), { kind: 'bundled', release: buildIdentity.sourceHash }, new AbortController().signal);
  await writeFile(join(cached.path, 'entry.mjs'), 'corrupt cached bytes');
  const services = await createPluginServices(f.persistence, f.directory, f.options); assert.deepEqual(await readFile(join(cached.path, 'entry.mjs')), f.bytes); assert.equal((await services.manager.library()).recovery, undefined); assert.ok((await readdir(store.root)).some(name => name.startsWith('.quarantine-'))); await services.close();
});

test('malformed enabled package metadata remains removable through recovery selection without loading it', async t => {
  const f = await fixture(t), first = await createPluginServices(f.persistence, f.directory, f.options), manifest = { ...f.manifest, id: 'test.bad-metadata', enabledByDefault: false };
  const third = await first.packages.publish(manifest, new Map([['entry.mjs', f.bytes]]), { kind: 'local', path: 'fixture' }, new AbortController().signal), current = (await first.selections.read()).active;
  await first.manager.select(current.generation, [...current.packages, { package: third.reference, enabled: true, grants: [], grantRevision: 1 }], new AbortController().signal); await first.close();
  await writeFile(join(third.path, 'ada-plugin.json'), '{not valid JSON');
  const recovery = await createPluginServices(f.persistence, f.directory, f.options), library = await recovery.manager.library(); assert.ok(library.recovery); assert.deepEqual(library.errors!.find(error => error.digest === third.reference.digest)!.reference, third.reference);
  await recovery.manager.select(library.state.active.generation, library.state.active.packages.filter(item => item.package.id !== third.reference.id), new AbortController().signal); assert.equal((await recovery.manager.library()).recovery, undefined); await recovery.close();
});

test('qualification probe inspects shipped code without publishing packages or initializing selection', async t => {
  const f = await fixture(t), services = await createPluginServices(f.persistence, f.directory, { ...f.options, probe: true, suspended: true });
  await assert.rejects(() => readFile(join(f.directory, 'plugins', 'selection.json')), { code: 'ENOENT' });
  await assert.rejects(() => readdir(join(f.directory, 'plugins', 'packages')), { code: 'ENOENT' });
  assert.equal((await services.plugins.catalog()).tools.length, 0); await services.close();
  await assert.rejects(() => readFile(join(f.directory, 'plugins', 'selection.json')), { code: 'ENOENT' });
});

test('qualification probe rejects a retained plugin conflicting with new core names without mutating selection', async t => {
  const f = await fixture(t), first = await createPluginServices(f.persistence, f.directory, f.options), manifest: PluginManifest = { ...f.manifest, id: 'test.old-alias', enabledByDefault: false, contributes: { tools: [{ id: 'old', aliases: ['finish_task'], description: 'Formerly available alias', input: {}, family: { id: 'test', description: 'Test' }, grants: [], resources: [], handler: 'old', standalone: true, effect: 'read', retry: 'safe', progressLabel: 'Test' }] } };
  const installed = await first.packages.publish(manifest, new Map([['entry.mjs', f.bytes]]), { kind: 'local', path: 'fixture' }, new AbortController().signal), current = (await first.selections.read()).active;
  const pending = await first.selections.prepare(current.generation, [...current.packages, { package: installed.reference, enabled: true, grants: [], grantRevision: 1 }], 'runtime'); await first.selections.commit(current.generation, pending.pending!.id, { releaseDigest: current.releaseDigest, buildCompositionDigest: current.buildCompositionDigest }); await first.close();
  const before = await readFile(join(f.directory, 'plugins', 'selection.json'));
  await assert.rejects(() => createPluginServices(f.persistence, f.directory, { ...f.options, probe: true, suspended: true }), /reserved/);
  assert.deepEqual(await readFile(join(f.directory, 'plugins', 'selection.json')), before);
});
