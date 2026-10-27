import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { availableAdaUpdate, checkAdaRelease, downloadAdaUpdate, releaseApi } from '../apps/desktop/src/updates/releases.ts';
import { UpdateService, officialPluginCatalog, type UpdateDependencies } from '../apps/desktop/src/updates/service.ts';
import { PluginJobs } from '../apps/server/src/plugins/jobs.ts';
import { GitHubReleaseClient, GitHubUpdateAccessError } from '../apps/desktop/src/updates/github.ts';
import type { GitHubReleaseAccess } from '../apps/desktop/src/updates/github.ts';
import type { PluginLibraryState, PluginManifest, PluginManagementCommand, PluginRef } from '../packages/protocol/src/plugins.ts';
import { groupPluginUpdates } from '../packages/protocol/src/updates.ts';

const bytes = Buffer.from('verified installer fixture');
const sha256 = createHash('sha256').update(bytes).digest('hex');
function release(version = '0.16.4', experimental = false) {
  return { draft: false, prerelease: experimental, tag_name: 'v' + version, html_url: `https://github.com/zF4ke/ada/releases/tag/v${version}`, body: 'Release notes', assets: [{ name: `Ada-Setup-${version}.exe`, browser_download_url: `https://github.com/zF4ke/ada/releases/download/v${version}/Ada-Setup-${version}.exe`, digest: 'sha256:' + sha256, size: bytes.length }] };
}
test('release discovery selects a newer verified official asset without downloading it', async () => {
  const seen: string[] = [];
  const found = await checkAdaRelease('0.16.3', false, new AbortController().signal, async url => { seen.push(String(url)); return Response.json([release('0.16.5', true), release(), release('0.16.2')]); });
  assert.equal(found?.version, '0.16.4'); assert.deepEqual(seen, [releaseApi]);
  assert.equal(availableAdaUpdate([release('0.16.5', true)], '0.16.3', true)?.version, '0.16.5');
  assert.equal(availableAdaUpdate([release('0.16.2')], '0.16.3', true), undefined);
  assert.equal(availableAdaUpdate([{ ...release(), draft: true }], '0.16.3', true), undefined);
  assert.equal(availableAdaUpdate([{ ...release(), html_url: 'https://other.test/release' }], '0.16.3', true), undefined);
  assert.equal(availableAdaUpdate([{ ...release(), assets: [{ ...release().assets[0], digest: undefined }] }], '0.16.3', true), undefined);
  assert.equal(availableAdaUpdate([{ ...release(), assets: [{ ...release().assets[0], browser_download_url: 'https://other.test/file.exe' }] }], '0.16.3', true), undefined);
});

test('private release metadata uses existing CLI access without downloading or requesting sign-in', async () => {
  let reads = 0;
  const github: GitHubReleaseAccess = { releases: async () => { reads++; return [release()]; }, download: async () => { assert.fail('Metadata checks must not download.'); } };
  const update = await checkAdaRelease('0.16.3', false, new AbortController().signal, async () => new Response(null, { status: 404 }), github);
  assert.equal(update?.version, '0.16.4'); assert.equal(update?.access, 'github-cli'); assert.equal(reads, 1);
  await assert.rejects(checkAdaRelease('0.16.3', false, new AbortController().signal, async () => new Response(null, { status: 500 }), github)); assert.equal(reads, 1);
});

test('private downloads use the owned CLI and still require exact size and hash verification', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada private update ')); t.after(() => rm(directory, { recursive: true, force: true }));
  const calls: string[][] = [];
  let delivered = bytes;
  const github = new GitHubReleaseClient({ directory, runtimeDirectory: resolve('dist/plugin-host'), executable: process.execPath, run: async request => {
    calls.push(request.arguments); assert.equal(request.environment?.GH_PROMPT_DISABLED, '1');
    if (request.arguments[0] === 'release') await writeFile(request.arguments[request.arguments.indexOf('--output') + 1]!, delivered);
    return { outcome: 'exited', exitCode: 0, started: true, released: true, truncated: false, stdout: request.arguments[0] === 'api' ? JSON.stringify([release()]) : '', stderr: '', outputBytes: 0 };
  } });
  const update = await checkAdaRelease('0.16.3', false, new AbortController().signal, async () => new Response(null, { status: 404 }), github);
  const target = await downloadAdaUpdate(update!, join(directory, 'updates'), new AbortController().signal, () => undefined, async () => { assert.fail('Private assets must use their CLI access.'); }, github);
  assert.deepEqual(await readFile(target), bytes); assert.equal(calls[0]![0], 'api'); assert.ok(calls[0]!.includes('GET')); assert.equal(calls[1]![0], 'release'); assert.ok(calls[1]!.includes('https://github.com/zF4ke/ada')); assert.ok(!calls.flat().includes('auth'));
  const corrupt: GitHubReleaseAccess = { releases: async () => [], download: async (_update, path) => { await writeFile(path, Buffer.alloc(bytes.length)); } };
  await assert.rejects(downloadAdaUpdate(update!, join(directory, 'updates'), new AbortController().signal, () => undefined, fetch, corrupt), /verification/);
  assert.equal((await readdir(join(directory, 'updates'))).length, 1);
  delivered = Buffer.alloc(bytes.length + 1);
  await assert.rejects(downloadAdaUpdate(update!, join(directory, 'updates'), new AbortController().signal, () => undefined, fetch, github), /exceeded/);
  assert.equal((await readdir(join(directory, 'updates'))).length, 1);
});

test('missing private release access is a retryable update error', async t => {
  const { service } = await updater(t, { fetch: async () => new Response(null, { status: 404 }), github: { releases: async () => { throw new GitHubUpdateAccessError(); }, download: async () => { assert.fail('No download is authorized.'); } } });
  const state = await service.check(); assert.equal(state.checking, false); assert.ok(state.errors.some(message => message.includes('gh auth login')));
});

test('cancelling private metadata joins the owned CLI request', async () => {
  const controller = new AbortController(); let entered!: () => void, cancelled = false;
  const started = new Promise<void>(done => { entered = done; });
  const github = new GitHubReleaseClient({ directory: resolve('artifacts'), runtimeDirectory: resolve('dist/plugin-host'), executable: process.execPath, run: async (_request, signal) => {
    entered(); await new Promise<void>(done => signal.addEventListener('abort', () => { cancelled = true; done(); }, { once: true }));
    return { outcome: 'cancelled', exitCode: null, started: true, released: true, truncated: false, stdout: '', stderr: '', outputBytes: 0 };
  } });
  const reading = github.releases(controller.signal); await started; controller.abort();
  await assert.rejects(reading); assert.equal(cancelled, true);
});

test('late private-download progress cannot overwrite a verified result', async t => {
  let lateProgress!: (bytes: number) => void;
  const github: GitHubReleaseAccess = { releases: async () => [release()], download: async (_update, path, _signal, progress) => { lateProgress = progress; await writeFile(path, bytes); } };
  const { service } = await updater(t, { fetch: async () => new Response(null, { status: 404 }), github });
  await service.check();
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  await service.downloadAda(); assert.equal(service.state().download?.ready, true);
  t.mock.timers.tick(200); lateProgress(1);
  assert.equal(service.state().download?.ready, true); assert.equal(service.state().download?.bytes, bytes.length);
});
test('explicit installer download verifies complete bytes and never executes them', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada update download ')); t.after(() => rm(directory, { recursive: true, force: true }));
  const update = availableAdaUpdate([release()], '0.16.3', false)!;
  const observed: number[] = [];
  const target = await downloadAdaUpdate(update, directory, new AbortController().signal, count => observed.push(count), async () => new Response(bytes));
  assert.deepEqual(await readFile(target), bytes); assert.equal(observed.at(-1), bytes.length);
});
test('corrupt, truncated and oversized installers leave no executable behind', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada rejected update ')); t.after(() => rm(directory, { recursive: true, force: true }));
  const update = availableAdaUpdate([release()], '0.16.3', false)!;
  for (const bad of [Buffer.from('x'), Buffer.alloc(bytes.length), Buffer.alloc(bytes.length + 1)]) {
    await assert.rejects(downloadAdaUpdate(update, directory, new AbortController().signal, () => undefined, async () => new Response(bad)), /verification|size/);
    assert.deepEqual(await readdir(directory), []);
  }
});

async function updater(t: test.TestContext, overrides: Partial<UpdateDependencies> = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada update coordinator ')); t.after(() => rm(directory, { recursive: true, force: true }));
  const before: PluginRef = { id: 'test.update', version: '1.0.0', digest: 'a'.repeat(64) }, after = { ...before, version: '1.1.0', digest: 'b'.repeat(64) };
  const manifest = (version: string): PluginManifest => ({ format: 1, id: before.id, version, name: 'Example', description: 'Fixture', license: 'MIT', engines: { ada: '>=0.16.0', pluginApi: '^1.0.0' }, hosts: ['desktop'], dependencies: {}, conflicts: [], after: [], grants: version === '1.0.0' ? ['network.read'] : ['network.read', 'network.write'], files: [], contributes: {} });
  const library: PluginLibraryState = {
    state: { format: 1, active: { format: 1, generation: 3, releaseDigest: 'c'.repeat(64), buildCompositionDigest: null, packages: [{ package: before, enabled: true, grants: ['network.read'], grantRevision: 1 }], updatedAt: '' }, previous: null, pending: null },
    installed: [{ reference: before, manifest: manifest('1.0.0'), receipt: { format: 1, package: before, manifestDigest: before.digest, origin: { kind: 'bundled', release: 'c'.repeat(64) }, acquiredAt: '' }, path: 'fixture', integrity: 'unverified' }],
    host: { kind: 'desktop', id: 'first-host', local: true }, progress: [], trust: 'Executable plugins run with your Windows account authority. Plugin processes are not an OS sandbox.',
  };
  const commands: PluginManagementCommand[] = [], seen: string[] = [];
  const service = new UpdateService({ version: '0.16.3', directory,
    fetch: async url => { seen.push(String(url)); return Response.json([release()]); },
    library: async host => host === 'desktop' ? structuredClone(library) : { ...structuredClone(library), installed: [], host: { kind: 'server', id: 'server', local: false } },
    catalog: async (url, host, hostId) => { assert.equal(url, officialPluginCatalog); assert.equal(host, 'desktop'); assert.equal(hostId, library.host.id); return { format: 1, id: 'test.catalog', packages: [{ id: before.id, version: after.version, name: 'Example', description: 'Fixture', url: 'https://example.test/plugin', sha256, bytes: bytes.length }] }; },
    command: async (value, host, hostId) => {
      assert.equal(host, 'desktop'); assert.equal(hostId, library.host.id); commands.push(value);
      if (value.kind === 'install') library.installed.push({ reference: after, manifest: manifest('1.1.0'), receipt: { format: 1, package: after, manifestDigest: after.digest, origin: { kind: 'catalog', catalog: officialPluginCatalog, artifact: 'https://example.test/plugin', digest: sha256 }, acquiredAt: '' }, path: 'fixture-new', integrity: 'unverified' });
      return {};
    }, publish: () => undefined, launch: async () => { throw new Error('Checks must not launch anything.'); }, ...overrides,
  });
  t.after(() => service.close()); await service.initialize(); assert.equal(service.state().settings.automatic, true);
  return { service, library, commands, seen, directory };
}

test('cancelling plugin downloads joins only their owned job and keeps the active selection', async t => {
  let entered!: () => void, releaseCleanup!: () => void;
  const started = new Promise<void>(done => { entered = done; });
  const cleanup = new Promise<void>(done => { releaseCleanup = done; });
  const jobId = '10000000-0000-4000-8000-000000000001', cancelled: string[] = [];
  const { service, library } = await updater(t, { delay: async () => new Promise(done => setTimeout(done, 5)),
    command: async command => {
      if (command.kind === 'install') { entered(); return { operationId: jobId }; }
      assert.equal(command.kind, 'cancel-job');
      if (command.kind === 'cancel-job') { cancelled.push(command.jobId); await cleanup; library.jobs![0]!.status = 'cancelled'; }
      return {};
    },
  });
  library.jobs = [{ id: jobId, kind: 'install', status: 'running', acceptedAt: '', updatedAt: '' }];
  const before = structuredClone(library.state.active);
  await service.check();
  const preparing = service.preparePlugins(service.state().plugins.map(item => item.id));
  const rejected = assert.rejects(preparing, /cancelled/i);
  await started;
  const stopping = service.cancelUpdate();
  await new Promise(done => setTimeout(done, 10));
  assert.equal(service.state().activity?.cancelling, true);
  releaseCleanup(); await stopping; await rejected;
  assert.deepEqual(cancelled, [jobId]); assert.deepEqual(library.state.active, before);
  assert.equal(service.state().activity, undefined);assert.equal(service.state().pluginBatchReview, undefined);
  assert.ok(service.state().pluginProgress?.every(item => item.status === 'cancelled'));
});

test('an update build remains cancellable after restart without cancelling unrelated plugin work', async t => {
  const jobId = '10000000-0000-4000-8000-000000000002', unrelated = '10000000-0000-4000-8000-000000000003';
  let library!: PluginLibraryState;
  const cancelled: string[] = [];
  const commands: UpdateDependencies['command'] = async command => {
    if (command.kind === 'select') { library.jobs = [{ id: jobId, kind: 'select', status: 'running', acceptedAt: '', updatedAt: '', progress: { id: jobId, phase: 'checking', at: '' } }, { id: unrelated, kind: 'select', status: 'running', acceptedAt: '', updatedAt: '' }]; return { operationId: jobId }; }
    if (command.kind === 'cancel-job') { cancelled.push(command.jobId); library.jobs!.find(item => item.id === command.jobId)!.status = 'cancelled'; }
    return {};
  };
  const fixture = await updater(t, { command: commands }); library = fixture.library;
  library.installed.push({ ...structuredClone(library.installed[0]!), reference: { ...library.installed[0]!.reference, version: '1.1.0', digest: 'b'.repeat(64) }, receipt: { format: 1, package: { ...library.installed[0]!.reference, version: '1.1.0', digest: 'b'.repeat(64) }, manifestDigest: 'b'.repeat(64), origin: { kind: 'catalog', catalog: officialPluginCatalog, artifact: 'https://example.test/plugin', digest: sha256 }, acquiredAt: '' } });
  await fixture.service.check(); const review = await fixture.service.preparePlugin(fixture.service.state().plugins[0]!.id);
  await fixture.service.applyPlugin(review.id); assert.equal(fixture.service.state().pluginOperations?.length, 1);
  fixture.service.close();
  const restarted = new UpdateService({ version: '0.16.3', directory: fixture.directory, library: async () => structuredClone(library), catalog: async () => ({ format: 1, id: 'test', packages: [] }), command: commands, publish: () => undefined, launch: async () => assert.fail('No installer launch') });
  t.after(() => restarted.close()); await restarted.initialize();
  const operation = restarted.state().pluginOperations![0]!; assert.ok(operation);
  library.host.id = 'changed-host'; await assert.rejects(restarted.cancelUpdate(operation.id), /original update host/); assert.equal(cancelled.length, 0);
  library.host.id = 'first-host'; await Promise.all([restarted.cancelUpdate(operation.id), restarted.cancelUpdate(operation.id)]);
  assert.deepEqual(cancelled, [jobId]); assert.equal(library.jobs!.find(item => item.id === unrelated)!.status, 'running'); assert.equal(restarted.state().pluginOperations?.length, 0);
  assert.equal(library.state.active.packages[0]!.package.version, '1.0.0');
});
test('automatic checks discover metadata; explicit download and access review precede plugin selection', async t => {
  const { service, commands, seen } = await updater(t);
  const state = await service.check(); assert.equal(state.plugins.length, 1); assert.equal(state.ada?.version, '0.16.4');
  assert.equal(commands.length, 0); assert.deepEqual(seen, [releaseApi]);
  const review = await service.preparePlugin(state.plugins[0]!.id);
  assert.equal(service.state().activity, undefined); assert.equal(service.state().pluginReview?.id, review.id);
  assert.equal(commands.length, 1); assert.equal(commands[0]!.kind, 'install');
  if (commands[0]!.kind === 'install') { assert.equal(commands[0]!.source.kind, 'catalog'); if (commands[0]!.source.kind === 'catalog') assert.equal(commands[0]!.source.sha256, sha256); }
  assert.deepEqual(review.currentGrants, ['network.read']); assert.deepEqual(review.manifest.grants, ['network.read', 'network.write']);
  await service.applyPlugin(review.id);
  assert.equal(service.state().activity, undefined); assert.equal(service.state().pluginReview, undefined);
  const selected = commands[1]!; assert.equal(selected.kind, 'select');
  if (selected.kind === 'select') { assert.equal(selected.expectedGeneration, 3); assert.equal(selected.packages[0]!.enabled, true); assert.equal(selected.packages[0]!.grantRevision, 2); assert.equal(selected.packages[0]!.package.version, '1.1.0'); }
});
test('a host or generation change invalidates downloaded plugin approval before selection', async t => {
  const { service, library, commands } = await updater(t);
  const state = await service.check(), review = await service.preparePlugin(state.plugins[0]!.id);
  library.host.id = 'other-host';
  await assert.rejects(service.applyPlugin(review.id), /host or selection changed/); assert.equal(commands.length, 1);
  library.host.id = 'first-host'; library.state.active.generation++;
  await assert.rejects(service.applyPlugin(review.id), /host or selection changed/); assert.equal(commands.length, 1);
});

test('unselected plugin review survives removal of superseded installed bytes', async t => {
  let current!: PluginLibraryState;
  const { service, library, commands } = await updater(t, { library: async host => {
    const copy = structuredClone(current);
    if (host === 'server') return { ...copy, installed: [], host: { kind: 'server', id: 'server', local: false } };
    if (copy.installed.length > 1) copy.installed = copy.installed.filter(item => item.reference.version !== '1.0.0');
    return copy;
  } });
  current = library; library.state.active.packages = [];
  const state = await service.check(), review = await service.preparePlugin(state.plugins[0]!.id);
  await service.applyPlugin(review.id);
  assert.equal(commands.length, 1);
  assert.equal(commands[0]!.kind, 'install');
  assert.equal(service.state().pluginReview, undefined);
});
test('disabling automatic checks persists the setting without another network check', async t => {
  const { service, seen } = await updater(t);
  const state = await service.configure({ automatic: false, experimental: false });
  assert.equal(state.settings.automatic, false); assert.deepEqual(seen, []);
  service.connectionChanged(); assert.deepEqual(seen, []);
});

test('damaged optional update preferences do not block startup or start a network check', async t => {
  const { service, directory, seen } = await updater(t);
  await mkdir(join(directory, 'desktop'), { recursive: true });
  await writeFile(join(directory, 'desktop/updates.json'), '{broken');
  await service.initialize();
  assert.equal(service.state().settings.automatic, false); assert.equal(service.state().errors.length, 1); assert.equal(seen.length, 0);
  await service.configure({ automatic: false, experimental: false }); assert.equal(service.state().errors.length, 0);
});

test('disabling checks aborts a held catalog response and releases the old check', async t => {
  let entered!: () => void, aborted = false;
  const waiting = new Promise<void>(done => { entered = done; });
  const { service } = await updater(t, { catalog: async (_url, _host, _hostId, signal) => {
    entered(); return new Promise((_done, reject) => { signal.addEventListener('abort', () => { aborted = true; reject(new Error('Catalog cancelled.')); }, { once: true }); });
  } });
  const check = service.check(); await waiting;
  await service.configure({ automatic: false, experimental: false }); await check;
  assert.equal(aborted, true); assert.equal(service.state().checking, false); assert.equal(service.state().settings.automatic, false);
});

test('automatic checks start after the startup delay and reread a disabled shared preference', async t => {
  let checked!: () => void, disabled!: () => void, requests = 0;
  const firstCheck = new Promise<void>(done => { checked = done; }), observedDisabled = new Promise<void>(done => { disabled = done; });
  const { service, directory, commands } = await updater(t, {
    fetch: async () => { requests++; checked(); return Response.json([]); },
    publish: state => { if (!state.settings.automatic) disabled(); },
  });
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] }); service.start();
  t.mock.timers.tick(19999); assert.equal(requests, 0);
  t.mock.timers.tick(1); await firstCheck; await service.check(); assert.equal(requests, 1); assert.equal(commands.length, 0);
  await mkdir(join(directory, 'desktop'), { recursive: true });
  await writeFile(join(directory, 'desktop/updates.json'), JSON.stringify({ automatic: false, experimental: false }));
  t.mock.timers.tick(6 * 60 * 60 * 1000); await observedDisabled;
  assert.equal(requests, 1); assert.equal(service.state().settings.automatic, false); assert.equal(commands.length, 0);
});

test('durable plugin admission retains the reviewed catalog hash and rejects malformed hashes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada reviewed catalog admission '));
  let receive!: (value: PluginManagementCommand) => void;
  const executed = new Promise<PluginManagementCommand>(done => { receive = done; });
  const jobs = new PluginJobs(directory, async value => { receive(value); }, async () => undefined);
  t.after(async () => { await jobs.close(); await rm(directory, { recursive: true, force: true }); });
  const owner = { commandId: 'fixture', owner: true as const, signal: new AbortController().signal, authorize: async () => true };
  await jobs.submit({ kind: 'install', source: { kind: 'catalog', catalog: officialPluginCatalog, id: 'test.update', version: '1.1.0', sha256 } }, owner);
  const command = await executed; assert.equal(command.kind, 'install');
  if (command.kind === 'install' && command.source.kind === 'catalog') assert.equal(command.source.sha256, sha256); else assert.fail('Catalog input changed.');
  await assert.rejects(jobs.submit({ kind: 'install', source: { kind: 'catalog', catalog: officialPluginCatalog, id: 'test.update', version: '1.1.0', sha256: 'invalid' } }, owner), /digest/);
});

async function batchUpdater(t: test.TestContext) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada batch updates '));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const ids = ['test.first', 'test.second', 'test.theme'];
  const reference = (id: string, version: string): PluginRef => ({ id, version, digest: createHash('sha256').update(id + version).digest('hex') });
  const manifest = (id: string, version: string): PluginManifest => ({ format: 1, id, version, name: id, description: 'Fixture', license: 'MIT', engines: { ada: '>=0.16.0', pluginApi: '^1.0.0' }, hosts: id === 'test.theme' ? ['desktop'] : ['desktop', 'server'], dependencies: {}, conflicts: [], after: [], grants: version === '1.0.0' ? ['network.read'] : ['network.read', 'network.write'], files: [], contributes: {} });
  const makeLibrary = (host: 'desktop' | 'server'): PluginLibraryState => ({
    state: { format: 1, active: { format: 1, generation: 3, releaseDigest: 'c'.repeat(64), buildCompositionDigest: null, packages: ids.map((id, index) => ({ package: reference(id, '1.0.0'), enabled: index === 0, grants: ['network.read'], grantRevision: 1 })), updatedAt: '' }, previous: null, pending: null },
    installed: ids.map(id => ({ reference: reference(id, '1.0.0'), manifest: manifest(id, '1.0.0'), receipt: { format: 1, package: reference(id, '1.0.0'), manifestDigest: reference(id, '1.0.0').digest, origin: { kind: 'bundled', release: 'c'.repeat(64) }, acquiredAt: '' }, path: 'fixture', integrity: 'unverified' })),
    host: { kind: host, id: host + '-host', local: true }, progress: [], trust: 'Executable plugins run with your Windows account authority. Plugin processes are not an OS sandbox.',
  });
  const libraries = { desktop: makeLibrary('desktop'), server: makeLibrary('server') };
  const commands: { value: PluginManagementCommand; host: 'desktop' | 'server' }[] = [];
  let failDownload = false, failServerSelection = false;
  const service = new UpdateService({ version: '0.16.5', directory, fetch: async () => Response.json([]),
    library: async host => structuredClone(libraries[host]),
    catalog: async () => ({ format: 1, id: 'test.catalog', packages: ids.map(id => ({ id, version: '1.1.0', name: id, description: 'Fixture', url: 'https://example.test/' + id, sha256, bytes: bytes.length })) }),
    command: async (value, host, hostId) => {
      const library = libraries[host]; assert.equal(hostId, library.host.id); commands.push({ value, host });
      if (value.kind === 'install' && value.source.kind === 'catalog') {
        if (failDownload && host === 'server') throw new Error('Fixture download failed.');
        const next = reference(value.source.id, '1.1.0');
        library.installed.push({ reference: next, manifest: manifest(next.id, next.version), receipt: { format: 1, package: next, manifestDigest: next.digest, origin: { kind: 'catalog', catalog: officialPluginCatalog, artifact: 'https://example.test/' + next.id, digest: sha256 }, acquiredAt: '' }, path: 'fixture-new', integrity: 'unverified' });
      } else if (value.kind === 'select') {
        if (host === 'server' && failServerSelection) throw new Error('Fixture selection failed.');
        assert.equal(value.expectedGeneration, library.state.active.generation);
        library.state.active.packages = value.packages; library.state.active.generation++;
      }
      return {};
    }, publish: () => undefined, launch: async () => assert.fail('No installer launch.'), delay: async () => undefined,
  });
  t.after(() => service.close());
  return { service, libraries, commands, failDownload: () => { failDownload = true; }, failServerSelection: () => { failServerSelection = true; } };
}

test('updates group local desktop and server parts while excluding server-only theme copies', async t => {
  const { service } = await batchUpdater(t);
  const state = await service.check();
  assert.equal(state.plugins.length, 5);
  assert.equal(groupPluginUpdates(state.plugins).length, 3);
  const first = state.plugins[0]!;
  const remote = { ...first, id: 'remote', host: 'server' as const, hostId: 'remote-host', local: false };
  assert.equal(groupPluginUpdates([...state.plugins, remote]).length, 4);
  assert.equal(groupPluginUpdates([first, { ...first, sha256: 'f'.repeat(64) }]).length, 2);
});

test('bulk update downloads for one review and selects every host once, retaining disabled states', async t => {
  const { service, libraries, commands } = await batchUpdater(t);
  const state = await service.check(); assert.equal(commands.length, 0);
  const review = await service.preparePlugins(state.plugins.map(item => item.id));
  assert.equal(review.items.length, 5); assert.ok(commands.every(command => command.value.kind === 'install'));
  assert.ok(review.items.every(item => item.manifest.grants.includes('network.write') && !item.currentGrants.includes('network.write')));
  await service.applyPlugins(review.id);
  const selections = commands.filter(command => command.value.kind === 'select');
  assert.deepEqual(selections.map(command => command.host), ['desktop', 'server']);
  for (const host of ['desktop', 'server'] as const) {
    const packages = libraries[host].state.active.packages;
    assert.equal(packages[0]!.enabled, true); assert.equal(packages[1]!.enabled, false);
    assert.equal(packages[0]!.package.version, '1.1.0'); assert.equal(packages[1]!.package.version, '1.1.0');
    assert.equal(packages[0]!.grantRevision, 2);
  }
  assert.equal(libraries.server.state.active.packages[2]!.package.version, '1.0.0');
  assert.equal(service.state().plugins.length, 0); assert.equal(service.state().pluginBatchReview, undefined);
  await assert.rejects(service.applyPlugins(review.id), /review/);
});

test('a changed bulk target rejects the whole approval before any selection', async t => {
  const { service, libraries, commands } = await batchUpdater(t);
  const state = await service.check(), review = await service.preparePlugins(state.plugins.map(item => item.id));
  libraries.server.state.active.generation++;
  await assert.rejects(service.applyPlugins(review.id), /host or selection changed/);
  assert.ok(commands.every(command => command.value.kind === 'install'));
});

test('a failed bulk download cannot approve or select the successful downloads', async t => {
  const { service, commands, failDownload } = await batchUpdater(t);
  const state = await service.check(); failDownload();
  await assert.rejects(service.preparePlugins(state.plugins.map(item => item.id)), /download failed/);
  assert.equal(service.state().pluginBatchReview, undefined);
  assert.equal(service.state().activity, undefined);
  assert.ok(service.state().pluginProgress?.some(item => item.status === 'failed'));
  assert.ok(service.state().pluginProgress?.every(item => ['ready', 'failed', 'cancelled'].includes(item.status)));
  assert.ok(commands.every(command => command.value.kind === 'install'));
});

test('partial bulk selection retains only the remaining approval and never replays a completed host', async t => {
  const { service, commands, failServerSelection } = await batchUpdater(t);
  const state = await service.check(), review = await service.preparePlugins(state.plugins.map(item => item.id));
  failServerSelection(); await assert.rejects(service.applyPlugins(review.id), /Some plugin updates were requested/);
  assert.ok(service.state().pluginBatchReview!.items.every(item => item.update.host === 'server'));
  assert.ok(service.state().plugins.every(item => item.host === 'server'));
  await assert.rejects(service.applyPlugins(review.id), /selection failed/);
  assert.equal(commands.filter(command => command.host === 'desktop' && command.value.kind === 'select').length, 1);
});

test('a metadata recheck before bulk approval cannot leave duplicate obsolete update rows', async t => {
  const { service } = await batchUpdater(t);
  const first = await service.check(), review = await service.preparePlugins(first.plugins.map(item => item.id));
  const rechecked = await service.check();
  assert.notEqual(first.plugins[0]!.id, rechecked.plugins[0]!.id);
  await service.applyPlugins(review.id);
  assert.deepEqual(service.state().plugins, []);
});

test('switching connections invalidates a bulk review before any selection', async t => {
  const { service, commands } = await batchUpdater(t);
  const state = await service.check(), review = await service.preparePlugins(state.plugins.map(item => item.id));
  service.connectionChanged();
  await assert.rejects(service.applyPlugins(review.id), /review/);
  assert.ok(commands.every(command => command.value.kind === 'install'));
});
