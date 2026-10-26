import { PluginCompositionHandoff } from '../apps/server/src/self-change/plugin-handoff.ts';
import { pluginLibraryRows } from '../packages/plugins/src/library.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, cp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PluginBinding, PluginManifest, PluginOperationContext, PluginWorkerRequest } from '../packages/protocol/src/plugins.ts';
import { PluginPackages, PluginSelections, digest, encodeArchive, sealBuildComposition } from '../packages/plugins/src/index.ts';
import { PluginCredentials } from '../apps/server/src/plugins/credentials.ts';
import { PluginBrokers, type PluginBrokerScope } from '../apps/server/src/plugins/brokers.ts';
import { PluginRuntime } from '../apps/server/src/plugins/runtime.ts';
import type { PluginPeer } from '../apps/server/src/plugins/peer.ts';
import { OwnedPluginPeer } from '../apps/server/src/plugins/peer.ts';
import { WindowsProcess, type OwnedProcess, type ProcessOutcome } from '../apps/server/src/work/process.ts';
import { PluginOwnerActions } from '../apps/server/src/plugins/owner-actions.ts';
import { PluginManager } from '../apps/server/src/plugins/manager.ts';
import { PluginCallError } from '../apps/server/src/plugins/errors.ts';
import { readPluginData } from '../apps/server/src/plugins/protected-state.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { rememberInputSecrets } from '../apps/server/src/plugins/input-secrets.ts';

const release = digest('base');
const protection = async (_action: 'protect' | 'unprotect', bytes: Buffer) => Buffer.from(bytes);

test('input secret declarations follow nested properties, arrays and local refs without treating public credential-shaped fields as secrets', () => {
  const remembered: unknown[] = [], secret = { type: 'string', writeOnly: true };
  const schema = { type: 'object', $defs: { secret }, properties: { access: { type: 'string' }, credentials: { type: 'object', properties: { clientSecret: { $ref: '#/$defs/secret' } } }, tokens: { type: 'array', items: { type: 'object', properties: { token: secret, label: { type: 'string' } } } }, composed: { allOf: [{ type: 'object', properties: { password: secret } }] }, recursive: { $ref: '#' } } };
  rememberInputSecrets(schema, { access: 'read-write', credentials: { clientSecret: 'private-nested-secret' }, tokens: [{ token: 'private-array-token', label: 'public account' }], composed: { password: 'private-composed-password' }, recursive: {} }, value => remembered.push(value));
  assert.deepEqual(remembered, ['private-nested-secret', 'private-array-token', 'private-composed-password']);
});
test('input secret traversal fails closed before an excessively deep marked value can reach a handler', () => {
  let schema: Record<string, unknown> = { type: 'string', writeOnly: true }, input: unknown = 'private-deep-input';
  for (let depth = 0; depth < 40; depth++) { schema = { type: 'object', properties: { nested: schema } }; input = { nested: input }; }
  let invoked = false;
  assert.throws(() => { rememberInputSecrets(schema, input, () => {}); invoked = true; }, /input secret schema exceeds the supported traversal limit/);
  assert.equal(invoked, false);
});
test('input secret root references visit recursive values and local refs cannot swallow traversal limits', () => {
  const schema = { type: 'object', properties: { secret: { type: 'string', writeOnly: true }, child: { $ref: '#' } } }, remembered: unknown[] = [];
  rememberInputSecrets(schema, { child: { secret: 'private-recursive-value' } }, value => remembered.push(value));
  assert.deepEqual(remembered, ['private-recursive-value']);
  let input: unknown = { secret: 'private-too-deep-value' }; for (let depth = 0; depth < 40; depth++) input = { child: input };
  let invoked = false;
  assert.throws(() => { rememberInputSecrets(schema, input, () => {}); invoked = true; }, /input secret schema exceeds the supported traversal limit/);
  assert.equal(invoked, false);
});
test('input secret declarations cover maps, matching properties, tuples and prefix items', () => {
  const secret = { type: 'string', writeOnly: true }, remembered: unknown[] = [];
  rememberInputSecrets({ type: 'object', properties: { label: { type: 'string' } }, patternProperties: { '^private_': secret }, additionalProperties: secret }, { label: 'public-label', private_token: 'private-pattern-token', other: 'private-map-token' }, value => remembered.push(value));
  rememberInputSecrets({ type: 'array', items: [{ type: 'string' }, secret], additionalItems: secret }, ['public-item', 'private-tuple-token', 'private-extra-token'], value => remembered.push(value));
  rememberInputSecrets({ type: 'array', prefixItems: [{ type: 'string' }, secret] }, ['public-prefix', 'private-prefix-token'], value => remembered.push(value));
  assert.deepEqual(remembered, ['private-pattern-token', 'private-map-token', 'private-tuple-token', 'private-extra-token', 'private-prefix-token']);
});
async function fixture(t: test.TestContext, effect: 'read' | 'write' = 'write') {
  const directory = await mkdtemp(join(tmpdir(), 'ada-plugin-runtime-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const bytes = Buffer.from('export default { handlers: {} };');
  const manifest: PluginManifest = { format: 1, id: 'test.runtime', name: 'Runtime test', version: '1.0.0', description: 'Fake worker', license: 'MIT', engines: { ada: '^0.16.0', pluginApi: '^1.0.0' }, hosts: ['server'], entries: { server: 'index.mjs' }, dependencies: {}, conflicts: [], after: [], grants: ['credential.read', 'credential.write', 'state.read', 'state.write', 'network.read', 'network.write'], network: { origins: ['https://example.test'] }, credentials: [{ slot: 'account', legacyFile: 'legacy.dpapi' }], files: [{ path: 'index.mjs', bytes: bytes.length, sha256: digest(bytes) }], contributes: {
    tools: [{ id: 'write', aliases: ['test_write'], description: 'Test operation', input: { type: 'object', additionalProperties: false, properties: {} }, family: { id: 'example', description: 'Example' }, grants: effect === 'read' ? ['credential.read'] : ['network.write'], resources: [{ key: 'example/account', mode: effect }], handler: 'write', standalone: true, effect, retry: 'inspect-before-retry', progressLabel: 'Writing example' }],
    actions: [{ id: 'disconnect', input: { type: 'object', properties: { token: { type: 'string', writeOnly: true } } }, handler: 'disconnect', grants: ['credential.write'], effect: 'credential', cleanup: true, purpose: 'disconnect' }],
  } };
  const packages = new PluginPackages(directory), installed = await packages.publish(manifest, new Map([['index.mjs', bytes]]), { kind: 'bundled', release }, new AbortController().signal), selections = new PluginSelections(directory, release);
  const pending = await selections.prepare(0, [{ package: installed.reference, enabled: true, grants: manifest.grants, grantRevision: 1 }], 'runtime'); await selections.commit(0, pending.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
  const binding: PluginBinding = { package: installed.reference, generation: 1, grantRevision: 1, releaseDigest: release };
  const context: PluginOperationContext = { taskId: randomUUID(), attemptId: randomUUID(), signal: new AbortController().signal, authorize: async () => true };
  return { directory, manifest, packages, installed, selections, binding, context };
}

test('handler errors preserve bounded redacted causes and failed reads are not cancellations', async t => {
  const f = await fixture(t, 'read'), credentials = new PluginCredentials(f.directory, protection), token = 'private-runtime-failure-sentinel';
  await credentials.write(f.manifest, 'account', { token }, 0);
  const brokers = new PluginBrokers(f.directory, f.selections, credentials);
  const runtime = new PluginRuntime({ ...f, brokers, peerFactory: () => ({ processId: randomUUID(), request: async (request, scope) => {
    if (request.method === 'activate' || request.method === 'deactivate') return null;
    await brokers.call('credential.read', { slot: 'account' }, scope);
    throw new Error('Provider HTTP 403: ' + token, { cause: new Error('The selected resource does not grant access.') });
  }, close: async () => true }) });
  const prepared = await runtime.prepare('test_write', {}, f.context), execution = await runtime.execute(prepared, f.context);
  assert.equal(execution.outcome, 'failed'); assert.equal(execution.released, true); assert.match(JSON.stringify(execution.value), /HTTP 403/); assert.match(JSON.stringify(execution.value), /selected resource does not grant access/); assert.ok(!JSON.stringify(execution).includes(token)); await runtime.close();
});

test('timeouts, explicit cancellation and unconfirmed activation cleanup keep distinct outcomes', async t => {
  for (const item of [
    { effect: 'read' as const, code: 'plugin_timeout' as const, released: true, activation: false, outcome: 'failed' },
    { effect: 'read' as const, code: 'plugin_cancelled' as const, released: true, activation: false, outcome: 'cancelled' },
    { effect: 'write' as const, code: 'plugin_timeout' as const, released: true, activation: false, outcome: 'uncertain' },
    { effect: 'read' as const, code: 'plugin_timeout' as const, released: false, activation: true, outcome: 'uncertain' },
  ]) {
    const f = await fixture(t, item.effect), runtime = new PluginRuntime({ ...f, peerFactory: () => ({ processId: randomUUID(), request: async request => {
      if (request.method === 'deactivate' || request.method === 'activate' && !item.activation) return null;
      throw new PluginCallError(item.code, item.code === 'plugin_timeout' ? 'Fixture call exceeded its time limit.' : 'Fixture call was cancelled.');
    }, close: async () => item.released }) });
    const prepared = await runtime.prepare('test_write', {}, f.context), execution = await runtime.execute(prepared, f.context);
    assert.equal(execution.outcome, item.outcome); assert.equal(execution.released, item.released); assert.equal((execution.value as { code: string }).code, item.code); if (item.effect === 'write') assert.equal((execution.value as { effectMayHaveOccurred: boolean }).effectMayHaveOccurred, true);
    await runtime.close();
  }
});

test('owner action diagnostics retain the safe cause while redacting credentials supplied before a broker call', async t => {
  const f = await fixture(t), commandId = randomUUID(), token = 'private-owner-input-sentinel';
  const runtime = new PluginRuntime({ ...f, peerFactory: () => ({ processId: randomUUID(), request: async request => {
    if (request.method === 'activate' || request.method === 'deactivate') return null;
    throw new Error('Credential provider HTTP 401: ' + token, { cause: new Error('The test account token expired.') });
  }, close: async () => true }) });
  const result = await runtime.action(f.binding, 'disconnect', { token }, { commandId, owner: true, signal: f.context.signal, authorize: f.context.authorize });
  assert.equal(result.outcome, 'uncertain'); assert.match(JSON.stringify(result), /HTTP 401/); assert.match(JSON.stringify(result), /test account token expired/); assert.ok(!JSON.stringify(result).includes(token));
  const record = await readPluginData<{ execution: unknown }>(join(f.directory, 'plugins', 'owner-actions', digest(commandId) + '.json')); assert.deepEqual(record!.execution, result); assert.ok(!JSON.stringify(record).includes(token)); await runtime.close();
});

test('credential tombstone prevents legacy resurrection after disconnect and package reinstall', async t => {
  const f = await fixture(t); await writeFile(join(f.directory, 'legacy.dpapi'), JSON.stringify({ token: 'old-private-token' }));
  const credentials = new PluginCredentials(f.directory, protection), migrated = await credentials.read(f.manifest, 'account'); assert.deepEqual(migrated.value, { token: 'old-private-token' });
  const disconnected = await credentials.disconnect(f.manifest, 'account', migrated.revision); assert.equal(disconnected.disconnected, true);
  const reopened = new PluginCredentials(f.directory, protection); assert.deepEqual(await reopened.read(f.manifest, 'account'), { revision: disconnected.revision, disconnected: true });
  await assert.rejects(() => reopened.write(f.manifest, 'account', { token: 'new' }, migrated.revision), /changed/);
  const saved = await reopened.write(f.manifest, 'account', { token: 'new-private-token' }, disconnected.revision); assert.equal(saved.disconnected, false);
});

test('broker enforces grants, preparation rules, origin bounds, revisions and redaction', async t => {
  const f = await fixture(t), credentials = new PluginCredentials(f.directory, protection); let fetches = 0;
  const brokers = new PluginBrokers(f.directory, f.selections, credentials, undefined, async () => { fetches++; return new Response('body', { status: 200 }); });
  const scope: PluginBrokerScope = { binding: f.binding, manifest: f.manifest, signal: f.context.signal, authorize: f.context.authorize, cleanup: false, phase: 'execute' };
  await brokers.call('credential.write', { slot: 'account', expectedRevision: 0, value: { token: 'private-secret-token' } }, scope);
  assert.deepEqual(brokers.redact({ error: 'private-secret-token leaked' }), { error: '[redacted] leaked' });
  await assert.rejects(() => brokers.call('network.fetch', { url: 'https://other.test/' }, scope), /undeclared/); assert.equal(fetches, 0);
  await assert.rejects(() => brokers.call('network.fetch', { url: 'https://example.test/', method: 'POST' }, { ...scope, phase: 'prepare' }), /preparation|cannot send/);
  const first = await brokers.call('state.write', { slot: 'settings', expectedRevision: 0, value: { enabled: true } }, scope); assert.deepEqual(first, { revision: 1, schemaId: 'ada:legacy', value: { enabled: true } });
  await assert.rejects(() => brokers.call('state.write', { slot: 'settings', expectedRevision: 0, value: {} }, scope), /changed/);
  await brokers.call('network.fetch', { url: 'https://example.test/' }, scope); assert.equal(fetches, 1);
  const pending = await f.selections.prepare(1, [{ package: f.installed.reference, enabled: true, grants: [], grantRevision: 2 }], 'runtime');
  await assert.rejects(() => brokers.call('credential.read', { slot: 'account' }, scope), /revoked/);
  await assert.rejects(() => brokers.call('credential.read', { slot: 'account' }, { ...scope, cleanup: true }), /only disconnect/);
  await assert.rejects(() => brokers.call('credential.disconnect', { slot: 'account' }, { ...scope, cleanup: true }), /Lifecycle teardown/);
  await brokers.call('credential.disconnect', { slot: 'account' }, { ...scope, cleanup: true, actionPurpose: 'disconnect' }); await f.selections.cancel(pending.active.generation);
});

test('owner-action ledger never repeats a sent effect after restart or ambiguous failure', async t => {
  const f = await fixture(t), commandId = randomUUID(), context = { commandId, owner: true as const, signal: f.context.signal, authorize: async () => true }; let calls = 0;
  const ledger = new PluginOwnerActions(f.directory), execution = await ledger.execute(f.binding, 'change', { secret: 'never persisted raw' }, context, async () => { calls++; throw new Error('lost response'); });
  assert.equal(execution.outcome, 'uncertain'); assert.equal(calls, 1);
  const recovered = await new PluginOwnerActions(f.directory).execute(f.binding, 'change', { secret: 'never persisted raw' }, context, async () => { calls++; return { outcome: 'succeeded', released: true, value: null }; });
  assert.equal(recovered.outcome, 'uncertain'); assert.equal(calls, 1);
  await assert.rejects(() => ledger.execute(f.binding, 'change', { different: true }, context, async () => execution), /another action/);
});

test('runtime records process identity, suspends imports and reconciles restart without loading removed code', async t => {
  const f = await fixture(t); let imports = 0, calls = 0;
  const runtime = new PluginRuntime({ ...f, suspended: true, probeReleased: async () => true, peerFactory: () => { imports++; return { processId: randomUUID(), request: async request => { calls++; return request.method === 'activate' || request.method === 'deactivate' ? null : { outcome: 'succeeded', released: true, value: { done: true } }; }, close: async () => true }; } });
  assert.equal((await runtime.catalog()).tools.length, 0); assert.equal((await runtime.catalog(true)).tools.length, 2); assert.equal(imports, 0);
  await assert.rejects(() => runtime.prepare('test_write', {}, f.context), /suspended|unavailable/); assert.equal(imports, 0);
  await runtime.resume(release); const operation = await runtime.prepare('test_write', {}, f.context); assert.match(operation.binding.processId!, /^[a-f0-9-]{36}$/);
  assert.equal((await runtime.execute(operation, f.context)).outcome, 'succeeded'); assert.equal(imports, 1);
  const beforeRecovery = calls; await runtime.suspend();
  const recovered = await runtime.recover(operation.binding, operation.tool, {}, f.context); assert.equal(recovered.outcome, 'uncertain'); assert.equal(recovered.released, true); assert.equal(calls, beforeRecovery + 1);
  await runtime.close();
});

test('disable revokes first, cancels every package call and keeps uncertain sent writes', async t => {
  const f = await fixture(t); let closed = 0, entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const runtime = new PluginRuntime({ ...f, peerFactory: (): PluginPeer => ({ processId: randomUUID(),
    request: async (request: Omit<PluginWorkerRequest, 'protocol' | 'id'>, scope: PluginBrokerScope) => {
      if (request.method === 'activate' || request.method === 'deactivate') return null;
      entered(); return new Promise((_resolve, reject) => scope.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }));
    }, close: async () => { closed++; return true; } }) });
  const manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } });
  const operation = await runtime.prepare('test_write', {}, f.context), execution = runtime.execute(operation, f.context); await started;
  await manager.select(1, [{ package: f.installed.reference, enabled: false, grants: f.manifest.grants, grantRevision: 1 }], new AbortController().signal);
  const observed = await execution; assert.equal(observed.outcome, 'uncertain'); assert.equal(observed.released, true); assert.ok(closed > 0);
  assert.equal((await runtime.catalog()).tools.length, 0); await assert.rejects(() => runtime.execute(operation, f.context), /revoked/); await runtime.close();
});

test('owned worker startup timeout also covers a process owner that never reports ready', async t => {
  const f = await fixture(t), brokers = new PluginBrokers(f.directory, f.selections, new PluginCredentials(f.directory, protection)); let cancelled = false;
  class NeverStarts extends WindowsProcess {
    override start(): OwnedProcess {
      const result: ProcessOutcome = { outcome: 'cancelled', started: false, released: true, exitCode: null, stdout: '', stderr: '', outputBytes: 0, truncated: false };
      let finish!: (value: ProcessOutcome) => void;
      return { ready: new Promise(() => {}), done: new Promise(resolve => { finish = resolve; }), snapshot: () => result, write: () => {}, cancel: () => { cancelled = true; finish(result); } };
    }
  }
  const peer = new OwnedPluginPeer(f.directory, f.installed.path, brokers, new NeverStarts()), scope: PluginBrokerScope = { binding: f.binding, manifest: f.manifest, signal: f.context.signal, authorize: f.context.authorize, cleanup: false };
  await assert.rejects(() => peer.request({ binding: f.binding, method: 'activate' }, scope, 10), /startup/); assert.equal(cancelled, true); assert.equal(await peer.close(), true);
});

test('uninstall archives package bytes and settings, and corrupted disabled code does not break manager metadata', async t => {
  const f = await fixture(t), runtime = new PluginRuntime(f), manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } });
  await writeFile(join(f.installed.path, 'index.mjs'), 'corrupt package');
  await assert.rejects(() => f.packages.inspect(f.installed.reference), /integrity|limit/);
  const library = await manager.library(); assert.equal(library.installed[0]!.integrity, 'invalid');
  await manager.manage({ kind: 'uninstall', package: f.installed.reference, expectedGeneration: 1 }, { commandId: randomUUID(), owner: true, signal: f.context.signal, authorize: async () => true });
  assert.equal((await manager.library()).installed.length, 0); assert.equal((await f.packages.list(true)).length, 1);
  assert.equal((await f.selections.read()).active.packages.length, 0); assert.equal((await f.selections.read()).previous!.packages.length, 1);
  manager.close(); await runtime.close();
});

test('task hooks run as bounded attributed read-only notifications', async t => {
  const f = await fixture(t), next = structuredClone(f.manifest); next.version = '1.1.0'; next.contributes.hooks = [{ id: 'start', event: 'task-start', handler: 'notify' }];
  const replacement = await f.packages.publish(next, new Map([['index.mjs', Buffer.from('export default { handlers: {} };')]]), { kind: 'bundled', release }, f.context.signal);
  const pending = await f.selections.prepare(1, [{ package: replacement.reference, enabled: true, grants: next.grants, grantRevision: 1 }], 'runtime'); await f.selections.commit(1, pending.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
  const runtime = new PluginRuntime({ ...f, peerFactory: (_installed, brokers): PluginPeer => ({ processId: randomUUID(), close: async () => true,
    request: async (request, scope) => {
      if (request.method === 'activate' || request.method === 'deactivate') return null;
      if (request.input === 'fail') throw new Error('Missing fixture file example-index.json');
      await assert.rejects(() => brokers.call('state.write', { slot: 'settings', expectedRevision: 0, value: {} }, scope), /cannot perform/);
      await assert.rejects(() => brokers.call('network.fetch', { url: 'https://example.test/' }, scope), /preparation/);
      return { guidance: 'Package-provided context' };
    } }) });
  const notifications = await runtime.notify('task-start', f.context); assert.deepEqual(notifications, [{ package: replacement.reference, hookId: 'start', guidance: 'Package-provided context' }]);
  const failed = await runtime.notify('task-start', f.context, 'fail'); assert.equal(failed[0]?.package.id, replacement.reference.id); assert.equal(failed[0]?.hookId, 'start'); assert.match(failed[0]?.error ?? '', /Missing fixture file example-index.json/);
  const tools = new LocalTools(f.directory).attachPlugins(runtime); runtime.notify = async () => { throw new Error('The package notification catalog could not be read.'); };
  const unavailable = await tools.notifyPluginTask('task-start', f.context); assert.equal(unavailable.length, 1); assert.match(unavailable[0]?.error ?? '', /notification catalog could not be read/); await tools.close();
});

test('invalid prepared resources close their worker and retain unconfirmed ownership', async t => {
  for (const released of [true, false]) {
    const f = await fixture(t), next = structuredClone(f.manifest); next.version = '1.1.0'; next.contributes.tools![0]!.prepare = 'resources';
    const replacement = await f.packages.publish(next, new Map([['index.mjs', Buffer.from('export default { handlers: {} };')]]), { kind: 'bundled', release }, f.context.signal);
    const pending = await f.selections.prepare(1, [{ package: replacement.reference, enabled: true, grants: next.grants, grantRevision: 1 }], 'runtime'); await f.selections.commit(1, pending.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
    let closed = 0; const runtime = new PluginRuntime({ ...f, peerFactory: () => ({ processId: randomUUID(), request: async request => request.method === 'prepare' ? { resources: [{ key: 'invalid', mode: 'invalid' }] } : null, close: async () => { closed++; return released; } }) });
    await assert.rejects(() => runtime.prepare('test_write', {}, f.context), released ? /invalid prepared resources/ : /invalid prepared resources.*cleanup is unconfirmed/);
    assert.equal(closed, 1); assert.equal(runtime.hasPending(f.context.taskId), !released); assert.equal(await runtime.close(), released);
  }
});

test('update selects a newer exact version without silently granting new capabilities', async t => {
  const f = await fixture(t), next = structuredClone(f.manifest); next.version = '1.1.0'; next.grants.push('knowledge.import');
  const archive = encodeArchive(next, new Map([['index.mjs', Buffer.from('export default { handlers: {} };')]])), runtime = new PluginRuntime(f), manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } });
  await manager.manage({ kind: 'update', package: f.installed.reference, expectedGeneration: 1, source: { kind: 'bundle', base64: archive.toString('base64'), sha256: digest(archive) } }, { commandId: randomUUID(), owner: true, signal: f.context.signal, authorize: async () => true });
  const active = (await f.selections.read()).active; assert.equal(active.generation, 2); assert.equal(active.packages[0]!.package.version, '1.1.0'); assert.equal(active.packages[0]!.enabled, true); assert.equal(active.packages[0]!.grants.includes('knowledge.import'), false); assert.equal((await f.packages.list()).length, 1);
  manager.close(); await runtime.close();
});

test('removing a patch with malformed metadata requires a rebuild using the sealed active patch list', async t => {
  const f = await fixture(t), composition = sealBuildComposition({ format: 1, upstream: { commit: 'a'.repeat(40), sourceHash: release }, packages: [f.installed.reference], order: [f.installed.reference.id],
    patches: [{ package: f.installed.reference, patch: { id: 'core', path: 'index.mjs', inputs: [{ path: 'apps/server/core.ts', sha256: digest('base') }] } }], dependencyLockDigest: digest('lock'), generatedSourceDigest: digest('assembled'), pluginApi: 1, clientContract: 'test', serverContract: 'test' });
  await f.selections.rebindRelease(1, { releaseDigest: release, buildCompositionDigest: composition.digest });
  await writeFile(join(f.installed.path, 'ada-plugin.json'), '{bad metadata'); let build = false;
  const runtime = new PluginRuntime(f), manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true }, buildComposition: composition, prepareBuild: async () => { build = true; throw new Error('Rebuild requires retained source repair.'); } });
  await assert.rejects(() => manager.select(2, [], new AbortController().signal), /retained source repair/); assert.equal(build, true);
  const state = await f.selections.read(); assert.equal(state.active.packages[0]!.enabled, true); assert.equal(state.pending!.kind, 'build'); assert.equal(state.pending!.status, 'blocked');
  await manager.close(); await runtime.close();
});

test('package image assets verify inventoried bytes and bounds without starting code or reading accounts', async t => {
  const f = await fixture(t), next = structuredClone(f.manifest); next.version = '1.1.0'; const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><path d="M0 0h1v1z"/></svg>'), large = Buffer.alloc(256 * 1024 + 1);
  next.files.push({ path: 'brand.svg', bytes: svg.length, sha256: digest(svg) }, { path: 'large.png', bytes: large.length, sha256: digest(large) });
  const installed = await f.packages.publish(next, new Map([['index.mjs', Buffer.from('export default { handlers: {} };')], ['brand.svg', svg], ['large.png', large]]), { kind: 'local', path: 'fixture' }, f.context.signal);
  const runtime = new PluginRuntime({ ...f, peerFactory: () => { throw new Error('Asset browsing must not start a worker.'); } }), manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } });
  assert.deepEqual(await manager.asset(installed.reference, 'brand.svg'), { mediaType: 'image/svg+xml', base64: svg.toString('base64'), bytes: svg.length, sha256: digest(svg) });
  await assert.rejects(() => manager.asset(installed.reference, '../credentials/account'), /paths|filename/); await assert.rejects(() => manager.asset(installed.reference, 'large.png'), /256 KiB/); await assert.rejects(() => manager.asset(installed.reference, 'index.mjs'), /image bytes/);
  await writeFile(join(installed.path, 'brand.svg'), '<svg>changed</svg>'); await assert.rejects(() => manager.asset(installed.reference, 'brand.svg'), /integrity|limit/);
  await manager.close(); await runtime.close();
});

test('sandbox documents expose only enabled declared views and never execute package code', async t => {
  const f = await fixture(t), manifest = structuredClone(f.manifest); manifest.version = '1.1.0'; const html = '<!doctype html><html><body><button>Disconnect</button><script>/* iframe-owned UI only */</script></body></html>', bytes = Buffer.from(html);
  manifest.files.push({ path: 'panel.html', bytes: bytes.length, sha256: digest(bytes) }); manifest.contributes.views = [{ id: 'panel', title: 'Example settings', path: 'panel.html', actions: ['disconnect'], kind: 'sandbox', slot: 'settings' }];
  const installed = await f.packages.publish(manifest, new Map([['index.mjs', Buffer.from('export default { handlers: {} };')], ['panel.html', bytes]]), { kind: 'local', path: 'fixture' }, f.context.signal);
  const pending = await f.selections.prepare(1, [{ package: installed.reference, enabled: true, grants: manifest.grants, grantRevision: 1 }], 'runtime'); await f.selections.commit(1, pending.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
  const runtime = new PluginRuntime({ ...f, peerFactory: () => { throw new Error('Reading HTML must not start package code.'); } }), manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } }), binding = { ...f.binding, package: installed.reference, generation: 2 };
  assert.deepEqual(await manager.view(binding, 'panel'), { title: 'Example settings', html, actions: ['disconnect'] }); await assert.rejects(() => manager.view(binding, 'undeclared'), /unavailable/);
  const disabled = await f.selections.prepare(2, [{ package: installed.reference, enabled: false, grants: manifest.grants, grantRevision: 1 }], 'runtime'); await f.selections.commit(2, disabled.pending!.id, { releaseDigest: release, buildCompositionDigest: null }); await assert.rejects(() => manager.view(binding, 'panel'), /revoked/);
  await manager.close(); await runtime.close();
});

test('concurrent disable and interrupted execution wait for the same owned cleanup proof', async t => {
  const f = await fixture(t); let entered!: () => void, finish!: (released: boolean) => void, observed = false;
  const started = new Promise<void>(resolve => { entered = resolve; }), proof = new Promise<boolean>(resolve => { finish = resolve; });
  const runtime = new PluginRuntime({ ...f, peerFactory: (): PluginPeer => ({ processId: randomUUID(), close: () => proof, request: async (request, scope) => {
    if (request.method === 'activate' || request.method === 'deactivate') return null;
    entered(); return new Promise((_resolve, reject) => scope.signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }));
  } }) });
  const manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } }), operation = await runtime.prepare('test_write', {}, f.context);
  const execution = runtime.execute(operation, f.context).then(value => { observed = true; return value; }); await started;
  const disabled = manager.select(1, [{ package: f.installed.reference, enabled: false, grants: f.manifest.grants, grantRevision: 1 }], new AbortController().signal);
  await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(observed, false); assert.equal(runtime.hasPending(f.context.taskId), true);
  finish(true); await disabled; assert.equal((await execution).released, true); await manager.close(); await runtime.close();
});

test('desktop plugin state and credentials stay separate from server state and legacy accounts', async t => {
  const f = await fixture(t), desktop = new PluginSelections(f.directory, release, 'desktop-plugins');
  await desktop.initializeIfAbsent([{ package: f.installed.reference, enabled: true, grants: f.manifest.grants, grantRevision: 1 }]);
  const serverCredentials = new PluginCredentials(f.directory, protection), desktopCredentials = new PluginCredentials(f.directory, protection, 'desktop-plugins');
  await writeFile(join(f.directory, 'legacy.dpapi'), JSON.stringify({ token: 'server-private-token' })); assert.deepEqual((await serverCredentials.read(f.manifest, 'account')).value, { token: 'server-private-token' }); assert.equal((await desktopCredentials.read(f.manifest, 'account')).value, undefined);
  const serverBroker = new PluginBrokers(f.directory, f.selections, serverCredentials), desktopBroker = new PluginBrokers(f.directory, desktop, desktopCredentials), scope: PluginBrokerScope = { binding: f.binding, manifest: f.manifest, signal: f.context.signal, authorize: f.context.authorize, cleanup: false };
  await serverBroker.call('state.write', { slot: 'settings', expectedRevision: 0, value: 'server' }, scope); await desktopBroker.call('state.write', { slot: 'settings', expectedRevision: 0, value: 'desktop' }, scope);
  assert.deepEqual(await serverBroker.call('state.read', { slot: 'settings' }, scope), { revision: 1, schemaId: 'ada:legacy', value: 'server' }); assert.deepEqual(await desktopBroker.call('state.read', { slot: 'settings' }, scope), { revision: 1, schemaId: 'ada:legacy', value: 'desktop' });
});


test('a successful replacement removes superseded bytes while active and pending versions stay runnable', async t => {
  const f = await fixture(t), runtime = new PluginRuntime(f), manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } });
  t.after(() => manager.close());
  const bytes = Buffer.from('export default { handlers: {} };'), next = await f.packages.publish({ ...f.manifest, version: '2.0.0' }, new Map([['index.mjs', bytes]]), { kind: 'catalog', catalog: 'https://example.test/catalog.json', artifact: 'https://example.test/package.ada-plugin', digest: 'a'.repeat(64) }, f.context.signal);
  const selection = { package: next.reference, enabled: false, grants: f.manifest.grants, grantRevision: 1 };
  const pending = await f.selections.prepare(1, [selection], 'runtime');
  assert.equal((await manager.library()).installed.length, 2);
  await f.packages.inspect(f.installed.reference);
  await f.selections.commit(1, pending.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
  const library = await manager.library();
  assert.deepEqual(library.installed.map(item => item.reference), [next.reference]);
  await assert.rejects(f.packages.inspect(f.installed.reference), /ENOENT|missing|not installed/i);
  assert.equal((await f.selections.read()).active.packages[0]!.enabled, false);
});


test('the library shows one plugin across retained versions and hosts without changing its active binding', async t => {
  const f = await fixture(t), runtime = new PluginRuntime(f), manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'server', local: true } });
  t.after(() => manager.close());
  const newer = { ...f.installed, reference: { ...f.installed.reference, version: '2.0.0', digest: 'b'.repeat(64) } };
  const library = await manager.library(), rows = pluginLibraryRows([{ host: 'server', hostId: 'server', item: newer }, { host: 'desktop', hostId: 'desktop', item: newer }, { host: 'server', hostId: 'server', item: f.installed }], { server: library });
  assert.equal(rows.length, 1); assert.equal(rows[0]!.parts.length, 3);
  assert.equal(rows[0]!.hostId, 'server'); assert.deepEqual(rows[0]!.item.reference, f.installed.reference);
});


for (const transaction of ['handoff', 'setup'] as const) test(`superseded packages survive an unfinished ${transaction} until replacement is confirmed`, async t => {
  const f = await fixture(t), runtime = new PluginRuntime(f), manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } });
  t.after(() => manager.close());
  const before = (await f.selections.read()).active, bytes = Buffer.from('export default { handlers: {} };');
  const next = await f.packages.publish({ ...f.manifest, version: '2.0.0' }, new Map([['index.mjs', bytes]]), { kind: 'bundled', release }, f.context.signal);
  const desired = [{ package: next.reference, enabled: false, grants: f.manifest.grants, grantRevision: 1 }];
  const pending = await f.selections.prepare(1, desired, 'runtime');
  const id = randomUUID(), folder = transaction === 'handoff' ? join(f.directory, 'plugin-compositions/handoffs') : join(f.directory, 'setup-recovery', id);
  await mkdir(folder, { recursive: true });
  const path = join(folder, transaction === 'handoff' ? id + '.json' : 'journal.json');
  const journal = transaction === 'handoff' ? { phase: 'selected', previous: before, startup: { desired } } : { phase: 'confirming' };
  await writeFile(path, JSON.stringify(journal));
  await f.selections.commit(1, pending.pending!.id, { releaseDigest: release, buildCompositionDigest: null });
  assert.equal((await manager.library()).installed.length, 2);
  await f.packages.inspect(f.installed.reference);
  await writeFile(path, JSON.stringify({ ...journal, phase: transaction === 'handoff' ? 'committed' : 'confirmed' }));
  assert.equal((await manager.library()).installed.length, 1);
});


test('manual code restore rehydrates deleted exact plugin bytes before its compatibility check', async t => {
  const f = await fixture(t), runtime = new PluginRuntime(f), manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true } });
  t.after(() => manager.close());
  const oldComposition = 'c'.repeat(64), nextRelease = 'b'.repeat(64), targetId = randomUUID();
  await f.selections.rebindRelease(1, { releaseDigest: release, buildCompositionDigest: oldComposition });
  const serverRoot = join(f.directory, 'engine-releases', targetId, 'package/resources/server');
  await mkdir(join(serverRoot, 'plugins'), { recursive: true });
  await cp(f.installed.path, join(serverRoot, 'plugins/test.runtime'), { recursive: true });
  await writeFile(join(serverRoot, 'builtin-inventory.json'), JSON.stringify({ format: 1, releaseDigest: release, packages: [{ path: 'plugins/test.runtime', digest: f.installed.reference.digest }] }));
  const bytes = Buffer.from('export default { handlers: {} };'), next = await f.packages.publish({ ...f.manifest, version: '2.0.0' }, new Map([['index.mjs', bytes]]), { kind: 'bundled', release: nextRelease }, f.context.signal);
  const pending = await f.selections.prepare(2, [{ package: next.reference, enabled: true, grants: f.manifest.grants, grantRevision: 1 }], 'build');
  await f.selections.commit(2, pending.pending!.id, { releaseDigest: nextRelease, buildCompositionDigest: 'd'.repeat(64) });
  assert.equal((await manager.library()).installed.length, 1);
  await assert.rejects(f.packages.inspect(f.installed.reference), /ENOENT/);
  const id = randomUUID(), handoff = new PluginCompositionHandoff(f.directory, release);
  const startup = await handoff.prepare({ id, mode: 'restore', target: { id: targetId, hash: release }, expected: null, taskId: null, createdAt: new Date().toISOString(), reason: 'Restore fixture.' }, { composition: { digest: oldComposition }, build: { version: '0.16.0' } });
  assert.ok(startup); await f.packages.inspect(f.installed.reference);
  assert.equal((await manager.library()).installed.length, 2, 'The pending restore protects its rehydrated code.');
  await handoff.select(id); await handoff.complete(id);
  assert.deepEqual((await f.selections.read()).active.packages[0]!.package, f.installed.reference);
});

test('unreadable retained package preferences suspend cleanup without hiding the library', async t => {
  const f = await fixture(t), runtime = new PluginRuntime(f);
  const older = await f.packages.publish({ ...f.manifest, version: '0.5.0' }, new Map([['index.mjs', Buffer.from('export default { handlers: {} };')]]), { kind: 'bundled', release }, f.context.signal);
  const manager = new PluginManager({ ...f, runtime, adaVersion: '0.16.0', host: { kind: 'server', id: 'test', local: true }, retainedPackages: async () => { throw new SyntaxError('Unreadable theme preference.'); } });
  t.after(() => manager.close());
  const library = await manager.library();
  assert.deepEqual(library.state.active.packages[0]!.package, f.installed.reference);
  assert.equal(library.installed.length, 2);
  await f.packages.inspect(older.reference);
  await f.packages.inspect(f.installed.reference);
});

async function desktopRetirementFixture(t: test.TestContext, version = '1.0.0') {
  const f = await fixture(t), packages = new PluginPackages(f.directory, { namespace: 'desktop-plugins' }), selections = new PluginSelections(f.directory, release, 'desktop-plugins');
  const bytes = new Map([['index.mjs', Buffer.from('export default { handlers: {} };')]]);
  const old = await packages.publish({ ...f.manifest, version, hosts: ['server', 'desktop'] }, bytes, { kind: 'bundled', release }, f.context.signal);
  const next = await f.packages.publish({ ...f.manifest, version: '1.2.0', hosts: ['server'] }, bytes, { kind: 'bundled', release }, f.context.signal);
  const root = join(f.directory, 'incoming-bundle');
  await mkdir(join(root, 'plugins'), { recursive: true }); await cp(next.path, join(root, 'plugins', next.reference.id), { recursive: true });
  await writeFile(join(root, 'builtin-inventory.json'), JSON.stringify({ format: 1, releaseDigest: release, packages: [{ path: 'plugins/' + next.reference.id, digest: next.reference.digest }] }));
  const runtime = new PluginRuntime({ ...f, packages, selections }), manager = new PluginManager({ ...f, packages, selections, runtime, adaVersion: '0.16.0', host: { kind: 'desktop', id: 'desktop', local: true } });
  t.after(() => manager.close());
  return { ...f, packages, selections, old, manager, root };
}

test('unsupported bundled package retirement resumes after Setup confirmation without restarting the manager', async t => {
  const f = await desktopRetirementFixture(t), folder = join(f.directory, 'setup-recovery', randomUUID()), path = join(folder, 'journal.json');
  await mkdir(folder, { recursive: true }); await writeFile(path, JSON.stringify({ phase: 'confirming' }));
  await f.manager.importBundled(f.root, f.context.signal, { initialize: false });
  await f.packages.inspect(f.old.reference);
  assert.equal((await f.manager.library()).installed.length, 1, 'Setup still protects the previous installation.');
  await writeFile(path, JSON.stringify({ phase: 'confirmed' }));
  assert.equal((await f.manager.library()).installed.length, 0, 'Deferred retirement removes the obsolete physical desktop copy.');
  await assert.rejects(f.packages.inspect(f.old.reference), { code: 'ENOENT' });
});

test('unsupported bundled package retirement does not delete a higher optional desktop version', async t => {
  const f = await desktopRetirementFixture(t, '2.0.0');
  await f.manager.importBundled(f.root, f.context.signal, { initialize: false });
  assert.deepEqual((await f.manager.library()).installed.map(item => item.reference), [f.old.reference]);
  await f.packages.inspect(f.old.reference);
});

test('probe-only bundled inventory does not retain a desktop retirement policy', async t => {
  const f = await desktopRetirementFixture(t);
  await f.manager.importBundled(f.root, f.context.signal, { publish: false, initialize: false });
  assert.deepEqual((await f.manager.library()).installed.map(item => item.reference), [f.old.reference]);
  await f.packages.inspect(f.old.reference);
});
