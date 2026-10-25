import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { PluginInstalled, PluginManifest, PluginRef, PluginSelection } from '../packages/protocol/src/plugins.ts';
import { PluginPackages, canonical, decodeArchive, digest, download, encodeArchive, isBase64, resolvePlugins, validateManifest, validateSchemaInput, PluginSelections } from '../packages/plugins/src/index.ts';

const release = digest('base-release');
const manifest = (id = 'test.example', content = Buffer.from('export default { handlers: {} };')): PluginManifest => ({
  format: 1, id, version: '1.0.0', name: id, description: 'Test package', license: 'MIT', engines: { ada: '^0.16.0', pluginApi: '^1.0.0' }, hosts: ['server'],
  entries: { server: 'index.mjs' }, dependencies: {}, after: [], conflicts: [], grants: ['network.read'], files: [{ path: 'index.mjs', bytes: content.length, sha256: digest(content) }], contributes: {},
});
async function home(t: test.TestContext) { const path = await mkdtemp(join(tmpdir(), 'ada-plugin-core-')); t.after(() => rm(path, { recursive: true, force: true })); return path; }
async function publish(store: PluginPackages, value = manifest()) { return store.publish(value, new Map([['index.mjs', Buffer.from('export default { handlers: {} };')]]), { kind: 'bundled', release }, new AbortController().signal); }
const select = (reference: PluginRef, enabled = true): PluginSelection => ({ package: reference, enabled, grants: ['network.read'], grantRevision: 1 });

test('authorship is optional readable attribution and preserves legacy package identity', () => {
  const original = manifest();
  assert.equal(canonical(validateManifest(original)), canonical(original));
  assert.equal(validateManifest({ ...original, author: 'Ada contributors' }).author, 'Ada contributors');
  for (const author of ['', '   ', 'x'.repeat(201), 'Owner\nVerified', '\u0000Owner', 7, {}]) assert.throws(() => validateManifest({ ...original, author }), /author/);
});

test('exact pending cancellation cannot cancel a replacement at the same active generation', async t => {
  const selections = new PluginSelections(await home(t), release), first = await selections.prepare(0, [], 'build');
  await selections.cancel(0, first.pending!.id);
  const replacement = await selections.prepare(0, [], 'build');
  await assert.rejects(() => selections.cancel(0, first.pending!.id), /changed before cancellation/);
  assert.equal((await selections.read()).pending!.id, replacement.pending!.id);
  await selections.requestCancellation(0, replacement.pending!.id);
  await assert.rejects(() => selections.commit(0, replacement.pending!.id, { releaseDigest: release, buildCompositionDigest: null }), /not ready for adoption/);
  await selections.cancel(0, replacement.pending!.id); assert.equal((await selections.read()).pending, null);
});

test('local, archive and transferred packages converge on immutable inventoried bytes', async t => {
  const directory = await home(t), source = join(directory, 'source'); await mkdir(source); const value = manifest(), bytes = Buffer.from('export default { handlers: {} };');
  await writeFile(join(source, 'ada-plugin.json'), canonical(value)); await writeFile(join(source, 'index.mjs'), bytes);
  const store = new PluginPackages(directory), first = await store.acquire({ kind: 'local', path: source }, new AbortController().signal), archive = await store.export(first.reference);
  const other = new PluginPackages(join(directory, 'other')); const imported = await other.acquire({ kind: 'bundle', base64: archive.toString('base64'), sha256: digest(archive) }, new AbortController().signal);
  assert.deepEqual(imported.reference, first.reference);
  const changed = { ...value, description: 'Changed without a version bump' };
  await assert.rejects(() => store.publish(changed, new Map([['index.mjs', bytes]]), { kind: 'bundled', release }, new AbortController().signal), /different bytes/);
  await writeFile(join(source, 'undeclared.mjs'), 'malicious'); await assert.rejects(() => store.acquire({ kind: 'local', path: source }, new AbortController().signal), /undeclared/);
  await writeFile(join(first.path, 'index.mjs'), 'changed'); await assert.rejects(() => store.inspect(first.reference), /integrity|byte limit/);
});

test('archive validation rejects escaping paths, aliases, changed inventory and duplicate bytes', () => {
  assert.equal(isBase64('A'.repeat(8_000_000)), true); assert.equal(isBase64('a=b='), false); assert.equal(isBase64('A==='), false);
  for (const path of ['../outside', 'C:/outside', '/absolute', 'folder\\file', 'file:stream', 'CON.txt', 'a./file']) {
    const value = manifest(); value.files[0]!.path = path; value.entries!.server = path; assert.throws(() => validateManifest(value));
  }
  const value = manifest(), bytes = Buffer.from('export default { handlers: {} };'), archive = JSON.parse(encodeArchive(value, new Map([['index.mjs', bytes]])).toString());
  archive.files.push(archive.files[0]); assert.throws(() => decodeArchive(Buffer.from(JSON.stringify(archive))), /duplicate/);
  const collision = manifest(); collision.files.push({ ...collision.files[0]!, path: 'INDEX.MJS' }); assert.throws(() => validateManifest(collision), /duplicate/);
  assert.throws(() => decodeArchive(Buffer.from(JSON.stringify({ format: 1, manifest: value, files: [{ path: 'index.mjs', base64: Buffer.from('different').toString('base64') }] }))), /integrity/);
});

test('Git acquisition reads pinned blobs without checkout and preserves binary files', async t => {
  const directory = await home(t), commit = 'a'.repeat(40), binary = Buffer.from([0, 255, 128, 1]), value = manifest();
  value.files.push({ path: 'asset.bin', bytes: binary.length, sha256: digest(binary) }); const calls: string[][] = [];
  const store = new PluginPackages(directory, { git: async (_cwd, args) => {
    calls.push(args); const command = args.find(arg => ['init', 'fetch', 'rev-parse', 'show', 'ls-tree'].includes(arg));
    if (command === 'rev-parse') return Buffer.from(commit);
    if (command === 'show') { const path = args.at(-1)!; if (path.endsWith(':ada-plugin.json')) return Buffer.from(canonical(value)); if (path.endsWith(':asset.bin')) return binary; return Buffer.from('export default { handlers: {} };'); }
    if (command === 'ls-tree') return Buffer.from(['ada-plugin.json', 'index.mjs', 'asset.bin'].map(path => '100644 blob ' + 'b'.repeat(40) + '\t' + path + '\0').join(''));
    return Buffer.alloc(0);
  } });
  const result = await store.acquire({ kind: 'git', url: 'https://example.test/package.git', commit }, new AbortController().signal);
  assert.equal(result.manifest.files.find(file => file.path === 'asset.bin')!.sha256, digest(binary));
  assert.ok(calls.some(args => args.includes('fetch') && args.includes(commit))); assert.ok(calls.every(args => !args.includes('checkout')));
  const resolved = await store.acquire({ kind: 'git', url: 'https://example.test/package.git', ref: 'release/stable' }, new AbortController().signal);
  assert.equal(resolved.receipt.origin.kind, 'git'); assert.ok(calls.some(args => args.includes('fetch') && args.includes('release/stable')));
  if (resolved.receipt.origin.kind === 'git') assert.equal(resolved.receipt.origin.commit, commit);
  await assert.rejects(() => store.acquire({ kind: 'git', url: 'https://token@example.test/package.git', commit }, new AbortController().signal), /credentials/);
  await assert.rejects(() => store.acquire({ kind: 'git', url: 'https://example.test/package.git', ref: '--upload-pack=bad' }, new AbortController().signal), /bounded Git/);
});

test('resolution uses SemVer, stable dependencies and explicit overlap ordering', async t => {
  const store = new PluginPackages(await home(t)), first = await publish(store, manifest('test.first')), secondManifest = manifest('test.second'); secondManifest.dependencies = { 'test.first': '^1.0.0' }; const second = await publish(store, secondManifest);
  const installed: PluginInstalled[] = [second, first], selections = [select(second.reference), select(first.reference)];
  assert.deepEqual(resolvePlugins(selections, installed, '0.16.3').order, ['test.first', 'test.second']);
  assert.deepEqual(resolvePlugins([...selections].reverse(), [...installed].reverse(), '0.16.3').order, ['test.first', 'test.second']);
  assert.throws(() => resolvePlugins([select(second.reference)], installed, '0.16.3'), /requires enabled/);
  assert.throws(() => resolvePlugins(selections, installed, '0.17.0'), /incompatible/);
  const reserved = structuredClone(installed); reserved[0]!.manifest.contributes.tools = [{ id: 'reserved', aliases: ['finish_task'], description: 'Reserved alias', input: {}, family: { id: 'test', description: 'Test' }, grants: [], resources: [], handler: 'reserved', standalone: true, effect: 'read', retry: 'safe', progressLabel: 'Test' }];
  assert.throws(() => resolvePlugins(selections, reserved, '0.16.3', [], ['finish_task']), /reserved/);
  const cycle = structuredClone(installed); cycle.find(item => item.reference.id === 'test.first')!.manifest.dependencies['test.second'] = '*'; assert.throws(() => resolvePlugins(selections, cycle, '0.16.3'), /cycle/);
  const conflict = structuredClone(installed); conflict[0]!.manifest.conflicts = ['test.first']; assert.throws(() => resolvePlugins(selections, conflict, '0.16.3'), /conflicts/);
  const touching = structuredClone(installed);
  for (const item of touching) item.manifest.contributes.patches = [{ id: 'patch', path: 'index.mjs', inputs: [{ path: 'apps/server/main.ts', sha256: digest('before') }], outputs: [{ path: 'apps/server/main.ts', sha256: digest('after') }] }];
  assert.deepEqual(resolvePlugins(selections, touching, '0.16.3').order, ['test.first', 'test.second']);
  assert.deepEqual(resolvePlugins([...selections].reverse(), [...touching].reverse(), '0.16.3').order, ['test.first', 'test.second']);
});

test('selection CAS makes revocation durable before cleanup and rolls back exact identities', async t => {
  const directory = await home(t), store = new PluginPackages(directory), item = await publish(store), selections = new PluginSelections(directory, release), peer = new PluginSelections(directory, release);
  const pending = await selections.prepare(0, [select(item.reference)], 'runtime'); await selections.commit(0, pending.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
  const prior = (await selections.read()).active, binding = { package: item.reference, generation: 1, grantRevision: 1, releaseDigest: release };
  await selections.requireBinding(binding, ['network.read']);
  const disabled = await selections.prepare(1, [select(item.reference, false)], 'runtime'); await assert.rejects(() => peer.requireBinding(binding, []), /revoked/);
  await assert.rejects(() => peer.commit(0, disabled.pending!.id, { releaseDigest: release, buildCompositionDigest: null }), /changed/);
  await selections.commit(1, disabled.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
  await selections.restoreExact(prior, 2); const restored = await selections.read(); assert.equal(restored.active.generation, 3); assert.deepEqual(restored.active.packages, prior.packages); assert.equal(restored.active.releaseDigest, release);
  assert.equal((await selections.protectedPackages()).length, 2);
});

test('catalog identity/hash mismatch is rejected before installation', async t => {
  const value = manifest(), archive = encodeArchive(value, new Map([['index.mjs', Buffer.from('export default { handlers: {} };')]]));
  const store = new PluginPackages(await home(t), { fetch: async (url: string | URL | Request) => String(url).endsWith('catalog') ? new Response(JSON.stringify({ format: 1, id: 'test', packages: [{ id: value.id, version: value.version, name: value.name, description: value.description, url: 'https://example.test/artifact', bytes: archive.length, sha256: '0'.repeat(64) }] })) : new Response(archive.toString()) });
  await assert.rejects(() => store.acquire({ kind: 'catalog', catalog: 'https://example.test/catalog', id: value.id, version: value.version }, new AbortController().signal), /integrity/);
});

test('a catalog update cannot replace the artifact hash approved during review', async t => {
  const value = manifest(), seen: string[] = [];
  const store = new PluginPackages(await home(t), { fetch: async url => {
    seen.push(String(url));
    return Response.json({ format: 1, id: 'test', packages: [{ id: value.id, version: value.version, name: value.name, description: value.description, url: 'https://example.test/artifact', bytes: 100, sha256: 'a'.repeat(64) }] });
  } });
  await assert.rejects(store.acquire({ kind: 'catalog', catalog: 'https://example.test/catalog', id: value.id, version: value.version, sha256: 'b'.repeat(64) }, new AbortController().signal), /reviewed catalog artifact changed/);
  assert.deepEqual(seen, ['https://example.test/catalog']);
});

test('artifact downloads follow bounded HTTPS redirects and reject loops and downgrades', async () => {
  const seen: string[] = [];
  const fetched = await download('https://example.test/release', 100, new AbortController().signal, async url => { seen.push(String(url)); return String(url).endsWith('/release') ? new Response(null, { status: 302, headers: { location: 'https://cdn.example.test/file' } }) : new Response('artifact'); });
  assert.equal(fetched.toString(), 'artifact'); assert.deepEqual(seen, ['https://example.test/release', 'https://cdn.example.test/file']);
  await assert.rejects(() => download('https://example.test/loop', 100, new AbortController().signal, async () => new Response(null, { status: 302, headers: { location: '/loop' } })), /loop/);
  await assert.rejects(() => download('https://example.test/file', 100, new AbortController().signal, async () => new Response(null, { status: 302, headers: { location: 'http://example.test/file' } })), /HTTPS/);
});

test('decoded compressed downloads enforce their decoded bound without comparing the wire length', async () => {
  const signal = new AbortController().signal;
  const compressed = async () => new Response('decoded catalog', { headers: { 'content-encoding': 'gzip', 'content-length': '8' } });
  assert.equal((await download('https://example.test/catalog', 32, signal, compressed)).toString(), 'decoded catalog');
  await assert.rejects(() => download('https://example.test/catalog', 10, signal, compressed), /byte limit/);
  await assert.rejects(() => download('https://example.test/catalog', 32, signal, async () => new Response('short', { headers: { 'content-length': '12' } })), /truncated/);
});

test('first-start default selection initializes once and preserves explicit disables on later startup', async t => {
  const directory = await home(t), store = new PluginPackages(directory), item = await publish(store), selections = new PluginSelections(directory, release);
  const initialized = await selections.initializeIfAbsent([select(item.reference)]); assert.equal(initialized.active.generation, 1);
  const pending = await selections.prepare(1, [select(item.reference, false)], 'runtime'); await selections.commit(1, pending.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
  const restarted = await new PluginSelections(directory, release).initializeIfAbsent([select(item.reference)]); assert.equal(restarted.active.packages[0]!.enabled, false); assert.equal(restarted.active.generation, 2);
  const desktop = new PluginSelections(directory, release, 'desktop-plugins'); await desktop.initializeIfAbsent([]); assert.equal((await desktop.read()).active.packages.length, 0); assert.equal((await selections.read()).active.packages.length, 1);
});

test('whole-state rollback CAS rejects a newer pending change at the same active generation', async t => {
  const directory = await home(t), store = new PluginPackages(directory), item = await publish(store), selections = new PluginSelections(directory, release);
  const original = await selections.initializeIfAbsent([select(item.reference)]), expected = await selections.read();
  await selections.prepare(expected.active.generation, [select(item.reference)], 'build');
  await assert.rejects(() => selections.restoreIfExact(expected, original.active), /changed before rollback/); await assert.rejects(() => selections.removeIfExact(expected), /changed before namespace/);
  const unchanged = await selections.read(); await selections.restoreIfExact(unchanged, original.active); assert.equal((await selections.read()).active.generation, 2);
  const exact = await selections.read(); await selections.removeIfExact(exact); assert.equal((await selections.read()).active.generation, 0);
});

test('repeated metadata documents and independent packages can reuse JSON Schema IDs', () => {
  const value = manifest(); value.contributes.tools = [{ id: 'schema', description: 'Schema fixture', input: { $id: 'https://example.test/input', type: 'object', required: ['text'], properties: { text: { type: 'string' } } }, family: { id: 'test', description: 'Test' }, grants: [], resources: [], handler: 'schema', standalone: true, effect: 'read', retry: 'safe', progressLabel: 'Test' }];
  for (let index = 0; index < 20; index++) validateManifest(JSON.parse(JSON.stringify(value)));
  const other = manifest('test.other'); other.contributes.tools = [{ ...value.contributes.tools[0]!, input: { $id: 'https://example.test/input', type: 'integer' } }]; validateManifest(other);
  validateSchemaInput(value.contributes.tools[0]!.input, { text: 'value' }); validateSchemaInput(other.contributes.tools[0]!.input, 1); assert.throws(() => validateSchemaInput(other.contributes.tools![0]!.input, { text: 'wrong schema' }));
});
