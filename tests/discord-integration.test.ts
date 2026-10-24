import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../apps/server/src/http.ts';
import { resolveToolDiscovery, taskToolCatalog } from '../apps/server/src/work/tool-catalog.ts';
import { requiresStandaloneOperation } from '../apps/server/src/work/operation-policy.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { builtinPluginFixture, installBuiltinServerFixture } from './builtin-plugin-fixture.ts';
import { digest } from '../packages/plugins/src/identity.ts';

test('Discord Settings and admitted package tools keep credentials private while reading and retaining selected messages', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada Discord integration ')), token = 'private_integration_discord_token_sentinel';
  const originalFetch = globalThis.fetch, urls: string[] = [];
  const account = { id: '100000000000000001', username: 'fixture', global_name: 'Fixture owner' };
  const channelId = '100000000000000002', messageId = '100000000000000003';
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.protocol === 'http:') return originalFetch(input, init);
    urls.push(url.pathname); assert.equal(init?.method, 'GET'); assert.equal(new Headers(init?.headers).get('Authorization'), token);
    if (url.pathname === '/api/v10/users/@me') return Response.json(account);
    const message = { id: messageId, channel_id: channelId, type: 0, author: account, content: 'Read-only integrated note.', timestamp: '2026-10-16T12:00:00.000Z', edited_timestamp: null, attachments: [], embeds: [], mentions: [] };
    return Response.json(url.pathname.endsWith('/' + messageId) ? message : [message]);
  };
  globalThis.fetch = fetcher;
  let server: Awaited<ReturnType<typeof startServer>> | undefined, persistence: Persistence | undefined, plugins: Awaited<ReturnType<typeof builtinPluginFixture>> | undefined;
  try {
    server = await startServer(directory, { suspended: true, probe: true, devices: false }); await server.resumeRuntime();
    await installBuiltinServerFixture(directory, server, 'discord');
    const url = `http://127.0.0.1:${server.connection.port}/v1/models/discord`, headers = { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' };
    assert.equal((await fetch(url)).status, 401);
    assert.deepEqual(await (await fetch(url, { headers })).json(), { connected: false, access: 'read-only' }); assert.equal(urls.length, 0);
    assert.equal((await fetch(url, { method: 'POST', headers, body: JSON.stringify({ action: 'send', token }) })).status, 400); assert.equal(urls.length, 0);
    const connected = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ action: 'connect', token }) }); assert.equal(connected.status, 200); assert.equal((await connected.text()).includes(token), false);
    const toolHome = join(directory, 'tool-fixture'); await mkdir(toolHome, { recursive: true }); persistence = new Persistence(join(toolHome, 'ada.sqlite')); await persistence.ready;
    plugins = await builtinPluginFixture(toolHome, 'discord', { persistence, fetcher });
    assert.equal((await plugins.action('connect', { token })).outcome, 'succeeded');
    const slot = join(toolHome, 'plugins', 'credentials', digest('ada.discord'), 'account.json');
    assert.equal((await readFile(slot)).includes(Buffer.from(token)), false);
    const catalog = await plugins.tools.pluginCatalog(), schemas = plugins.tools.pluginSchemas(catalog), families = await plugins.tools.pluginFamilies();
    assert.ok(!taskToolCatalog(schemas, [], families).some(tool => tool.function.name === 'discord_read'));
    assert.deepEqual(resolveToolDiscovery({ families: ['discord'] }, schemas, families).loaded, ['capture_discord_messages', 'discord_read', 'prepare_discord_import']);
    await assert.rejects(plugins.prepare('discord_read', { action: 'account', token }), /schema|available|match/);
    assert.equal(requiresStandaloneOperation('capture_discord_messages', catalog.tools), true);
    assert.deepEqual(await plugins.prepare('discord_read', { action: 'messages', channelId }), [{ key: 'discord/account', mode: 'read' }]);
    const result = await plugins.run('discord_read', { action: 'messages', channelId });
    assert.equal(result.outcome, 'succeeded'); assert.equal(JSON.stringify(result).includes(token), false);
    const capture = await plugins.run('capture_discord_messages', { channelId, messageIds: [messageId] });
    assert.equal(capture.outcome, 'succeeded'); assert.equal(JSON.stringify(capture).includes(token), false);
    assert.equal((await plugins.run('capture_discord_messages', { channelId, messageIds: [messageId] }, async () => false)).outcome, 'cancelled');
    const disconnected = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ action: 'disconnect' }) }); assert.deepEqual(await disconnected.json(), { connected: false, access: 'read-only' });
  } finally { await plugins?.close(); await persistence?.close(); await server?.close(); globalThis.fetch = originalFetch; await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
