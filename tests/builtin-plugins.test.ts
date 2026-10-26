import { buildIdentity } from '../apps/server/src/build-identity.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { builtinPluginFixture, emptyBuiltinHome } from './builtin-plugin-fixture.ts';
import { googleWriteScopes } from '../resources/bundled-plugins/google-calendar/source/server/client.ts';
import { PluginManager } from '../apps/server/src/plugins/manager.ts';
import { ConversationStore } from '../apps/server/src/store.ts';
import { admittedPluginOperation } from '../apps/server/src/work/plugin-operation.ts';
import { reservedWorkToolNames } from '../apps/server/src/work/tools.ts';
import { Persistence } from '../apps/server/src/persistence.ts';

test('package OAuth retains explicit scope consent and completes in a fresh bound owner action', async () => {
  const home = await emptyBuiltinHome(); let exchanges = 0;
  const plugins = await builtinPluginFixture(home.path, 'google-calendar', { fetcher: async (url, init) => {
    assert.equal(String(url), 'https://oauth2.googleapis.com/token'); exchanges++;
    const body = new URLSearchParams(String(init?.body)); assert.equal(body.get('code'), 'fixture-code'); assert.equal(body.get('grant_type'), 'authorization_code');
    return Response.json({ access_token: 'private-access-token', refresh_token: 'private-refresh-token', token_type: 'bearer', expires_in: 3600, scope: googleWriteScopes.join(' ') });
  } });
  try {
    assert.equal((await plugins.action('configure', { clientId: '1234567890-fixture.apps.googleusercontent.com', clientSecret: 'private-client-secret' })).outcome, 'succeeded');
    const started = await plugins.action('authorize', { access: 'read-write' }), url = new URL((started.value as { url: string }).url);
    assert.deepEqual(url.searchParams.get('scope')!.split(' '), googleWriteScopes); assert.equal(exchanges, 0);
    const callback = new URL(url.searchParams.get('redirect_uri')!); callback.search = new URLSearchParams({ code: 'fixture-code', state: url.searchParams.get('state')! }).toString();
    assert.equal((await fetch(callback)).status, 200); assert.equal(exchanges, 0, 'The expired authorize call cannot use its broker later.');
    assert.equal((await plugins.action('state')).value && ((await plugins.action('state')).value as { authorizationPending: boolean }).authorizationPending, true);
    const completed = await plugins.action('complete'); assert.equal(completed.outcome, 'succeeded'); assert.equal(exchanges, 1);
    assert.deepEqual((completed.value as { permissions: unknown }).permissions, { calendar: 'read-write', tasks: 'read-write' });
    assert.ok(!JSON.stringify(completed).includes('private-'));
  } finally { await plugins.close(); await home.close(); }
});

test('disabling a package cancels a dispatched Google write without replay and re-enable retains the account', async () => {
  const home = await emptyBuiltinHome(); let sent!: () => void, writes = 0;
  const dispatched = new Promise<void>(resolve => { sent = resolve; });
  const plugins = await builtinPluginFixture(home.path, 'google-calendar', { fetcher: async (_url, init) => {
    if (init?.method === 'POST') { writes++; sent(); return new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })); }
    return Response.json({ items: [] });
  } });
  const manager = new PluginManager({ packages: plugins.packages, selections: plugins.selections, runtime: plugins.runtime, adaVersion: buildIdentity.version, availableCompiledRefs: [plugins.installed.reference], reservedToolNames: reservedWorkToolNames(), host: { kind: 'server', id: 'fixture', local: true } });
  try {
    await plugins.credentials.write(plugins.manifest, 'account', { clientId: '1234567890-fixture.apps.googleusercontent.com', clientSecret: 'private-client-secret', access: 'private-access-token', refresh: 'private-refresh-token', expires: Date.now() + 3600000, scopes: googleWriteScopes }, 0);
    const pending = plugins.run('calendar_write_task', { action: 'create', taskListId: 'primary', title: 'One change only' });
    await dispatched;
    const current = await plugins.selections.read(); await manager.select(current.active.generation, current.active.packages.map(item => ({ ...item, enabled: false })), new AbortController().signal);
    const result = await pending; assert.ok(['failed', 'uncertain'].includes(result.outcome)); assert.equal((result.value as { effectMayHaveOccurred: boolean }).effectMayHaveOccurred, true); assert.equal(writes, 1);
    assert.equal((await plugins.runtime.catalog()).tools.length, 0);
    assert.ok((await plugins.credentials.read(plugins.manifest, 'account')).value, 'Disable preserves protected account data.');
    const disabled = await plugins.selections.read(); await manager.select(disabled.active.generation, disabled.active.packages.map(item => ({ ...item, enabled: true })), new AbortController().signal);
    assert.equal(((await plugins.action('state')).value as { connected: boolean }).connected, true);
    assert.equal((await plugins.run('calendar_tasks', { taskListId: 'primary', count: 5 })).outcome, 'succeeded'); assert.equal(writes, 1);
  } finally { await plugins.close(); await home.close(); }
});

test('admission retains the exact package binding and original identity, and a changed generation cannot dispatch it', async () => {
  const home = await emptyBuiltinHome(); let requests = 0;
  const plugins = await builtinPluginFixture(home.path, 'google-calendar', { fetcher: async () => { requests++; return Response.json({ items: [] }); } });
  const store = new ConversationStore(join(home.path, 'ada.sqlite'));
  try {
    store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: plugins.taskId, goal: 'Inspect this account.', model: 'fixture' });
    const claim = store.work.claim()!, call = plugins.context(), args = { count: 5 };
    const prepared = await plugins.tools.prepareOperation(plugins.taskId, 'calendar_list', args, call), binding = admittedPluginOperation(prepared.request)!;
    const effectKey = 'tool:original-native-call', attempt = store.work.admit(claim, { id: randomUUID(), effectKey, adapter: 'calendar_list', request: prepared.request, resources: prepared.resources }, call.attemptId).attempt;
    const retained = store.work.operation(plugins.taskId, effectKey)!;
    assert.equal(retained.adapter, 'calendar_list'); assert.deepEqual(admittedPluginOperation(retained.request), binding); assert.equal((retained.request as { count: number }).count, 5);
    assert.equal(binding.binding.package.digest, plugins.installed.reference.digest); assert.equal(binding.tool.effect, 'read'); assert.ok(binding.binding.processId);
    await assert.rejects(plugins.tools.prepareOperation(plugins.taskId, 'calendar_list', { count: 5, $adaPlugin: binding }, plugins.context()), /host operation metadata/);
    const current = await plugins.selections.read(), pending = await plugins.selections.prepare(current.active.generation, current.active.packages, 'runtime');
    await plugins.selections.commit(current.active.generation, pending.pending!.id, { releaseDigest: current.active.releaseDigest, buildCompositionDigest: null });
    await assert.rejects(plugins.tools.executeOperation(plugins.taskId, attempt.id, attempt.adapter, args, retained.request, call.signal, async () => { store.work.markSent(claim, attempt.id); return true; }), /generation|revoked|changed|binding/i);
    assert.equal(requests, 0); assert.equal(store.work.attempt(attempt.id)!.sentAt, null);
    store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true, result: { error: 'Stale generation refused.' } });
    assert.ok(store.work.progress(plugins.taskId).some(item => item.text === binding.tool.progressLabel) === false, 'A refused dispatch is not a success milestone.');
  } finally { store.close(); await plugins.close(); await home.close(); }
});

test('Discord broker redacts the token while preserving public account and imported message identities', async () => {
  const home = await emptyBuiltinHome(), persistence = new Persistence(join(home.path, 'ada.sqlite'));
  const account = { id: '100000000000000001', username: 'fixture_account_name', global_name: 'Fixture account owner' };
  const channelId = '100000000000000002', messageId = '100000000000000003', token = 'private_discord_fixture_token_abcdefghijklmnopqrstuvwxyz';
  const message = { id: messageId, channel_id: channelId, type: 0, author: account, content: 'Retain only this selected note.', timestamp: '2026-10-16T12:00:00.000Z', edited_timestamp: null, attachments: [], embeds: [], mentions: [] };
  let plugins: Awaited<ReturnType<typeof builtinPluginFixture>> | undefined;
  try {
    await persistence.ready;
    plugins = await builtinPluginFixture(home.path, 'discord', { persistence, fetcher: async url => Response.json(String(url).endsWith('/users/@me') ? account : [message]) });
    const connected = await plugins.action('connect', { token }); assert.equal(connected.outcome, 'succeeded');
    assert.equal((connected.value as { account: { id: string } }).account.id, account.id);
    assert.equal(((await plugins.action('state')).value as { account: { username: string } }).account.username, account.username);
    const read = await plugins.run('discord_read', { action: 'message', channelId, messageId });
    assert.equal(read.outcome, 'succeeded'); assert.equal((read.value as { accountId: string }).accountId, account.id); assert.ok(!JSON.stringify(read).includes(token));
    const captured = await plugins.run('capture_discord_messages', { channelId, messageIds: [messageId] }); assert.equal(captured.outcome, 'succeeded');
    const reference = (captured.value as { captured: { recordId: string }[] }).captured[0]!;
    const original = await persistence.knowledge('inspect', reference.recordId); assert.ok(original); assert.equal(original.origin, 'import');
    assert.equal(original.content.kind, 'source'); if (original.content.kind === 'source') assert.equal(original.content.external?.namespace, `discord/${account.id}/${channelId}`);
    assert.ok(!JSON.stringify(captured).includes(token));
  } finally { await plugins?.close(); await persistence.close(); await home.close(); }
});
