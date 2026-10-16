import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { startServer } from '../apps/server/src/http.ts';
import { discordConnection } from '../apps/server/src/work/discord.ts';
import { LocalTools, workTools } from '../apps/server/src/work/tools.ts';
import { resolveToolDiscovery, taskToolCatalog } from '../apps/server/src/work/tool-catalog.ts';
import { requiresStandaloneOperation } from '../apps/server/src/work/operation-policy.ts';
import { Persistence } from '../apps/server/src/persistence.ts';

test('Discord Settings and task tools keep credentials private while reading and retaining selected messages', { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada Discord integration ')), token = 'private_integration_discord_token_sentinel';
  const originalFetch = globalThis.fetch, urls: string[] = [];
  const account = { id: '100000000000000001', username: 'fixture', global_name: 'Fixture owner' };
  const channelId = '100000000000000002', messageId = '100000000000000003';
  try {
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input)); urls.push(url.pathname); assert.equal(init?.method, 'GET'); assert.equal(new Headers(init?.headers).get('Authorization'), token);
      if (url.pathname === '/api/v10/users/@me') return Response.json(account);
      return Response.json([{ id: messageId, channel_id: channelId, type: 0, author: account, content: 'Read-only integrated note.', timestamp: '2026-10-16T12:00:00.000Z', edited_timestamp: null, attachments: [], embeds: [], mentions: [] }]);
    };
    discordConnection(directory);
  } finally { globalThis.fetch = originalFetch; }
  const server = await startServer(directory, { suspended: true, probe: true, devices: false }); server.resumeRuntime();
  const url = `http://127.0.0.1:${server.connection.port}/v1/models/discord`, headers = { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' };
  const tools = new LocalTools(directory), task = randomUUID(), signal = new AbortController().signal;
  let persistence: Persistence | undefined;
  try {
    assert.equal((await fetch(url)).status, 401);
    assert.deepEqual(await (await fetch(url, { headers })).json(), { connected: false, access: 'read-only' }); assert.equal(urls.length, 0);
    const badAction = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ action: 'send', token }) }); assert.equal(badAction.status, 400); assert.equal(urls.length, 0);
    const connected = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ action: 'connect', token }) }); assert.equal(connected.status, 200);
    assert.equal((await connected.text()).includes(token), false);
    assert.equal((await readFile(join(directory, 'discord.credentials.dpapi'))).includes(Buffer.from(token)), false);
    assert.ok(!taskToolCatalog(workTools).some(tool => tool.function.name === 'discord_read'));
    assert.deepEqual(resolveToolDiscovery({ families: ['discord'] }, workTools).loaded, ['capture_discord_messages', 'discord_read']);
    await assert.rejects(tools.prepare(task, 'discord_read', { action: 'account', token }), /does not match/);
    assert.equal(requiresStandaloneOperation('capture_discord_messages'), true);
    assert.deepEqual(await tools.prepare(task, 'discord_read', { action: 'messages', channelId }), [{ key: 'discord/account', mode: 'read' }]);
    const result = await tools.execute(task, randomUUID(), 'discord_read', { action: 'messages', channelId }, signal, async () => true);
    assert.equal(result.outcome, 'succeeded'); assert.equal(JSON.stringify(result).includes(token), false);
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const capture = await tools.captureDiscord(persistence, { channelId, messageIds: [messageId] }, signal, async () => true);
    assert.equal(capture.outcome, 'succeeded'); assert.equal(JSON.stringify(capture).includes(token), false);
    const denied = await tools.captureDiscord(persistence, { channelId, messageIds: [messageId] }, signal, async () => false); assert.equal(denied.outcome, 'cancelled');
    const disconnected = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ action: 'disconnect' }) }); assert.deepEqual(await disconnected.json(), { connected: false, access: 'read-only' });
  } finally { await persistence?.close(); await tools.close(); await server.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
