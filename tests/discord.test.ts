import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { DiscordConnection, DiscordError } from '../resources/bundled-plugins/discord/source/server/client.ts';
import { ConversationStore } from '../apps/server/src/store.ts';
import type { DiscordReadRequest } from '../resources/bundled-plugins/discord/source/types.ts';
import type { Persistence } from '../apps/server/src/persistence.ts';
import type { Protection } from '../packages/security/src/protected-json.ts';

const token = 'sentinel_discord_secret_abcdefghijklmnopqrstuvwxyz';
const accountId = '1000000000000000001', channelId = '1000000000000000002', authorId = '1000000000000000003', messageId = '1234567890123456789', guildId = '1000000000000000004';
const account = { id: accountId, username: 'fixture', global_name: 'Fixture owner', email: 'not-returned@example.invalid', phone: 'not-returned' };
const sample = (id = messageId, content = 'A retained Discord note.') => ({ id, channel_id: channelId, type: 0, author: { id: authorId, username: 'correspondent', global_name: null }, content,
  timestamp: '2026-10-16T10:00:00.000Z', edited_timestamp: null, attachments: [], embeds: [], mentions: [] });
const json = (value: unknown, status = 200, headers: HeadersInit = {}) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const protection: Protection = async (_operation, bytes) => Buffer.from(bytes).reverse();
type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;
async function fixture(handler: Handler = () => json(account), native = false) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada Discord fixture ')), calls: { url: URL; init: RequestInit }[] = [], sleeps: number[] = [];
  let now = Date.parse('2026-10-16T12:00:00.000Z'), current = handler;
  const fetcher: typeof fetch = async (input, init) => { const url = new URL(String(input)); calls.push({ url, init: init ?? {} }); return current(url, init ?? {}); };
  const options = { fetcher, ...(!native ? { protection } : {}), now: () => now, sleep: async (milliseconds: number, signal: AbortSignal) => { signal.throwIfAborted(); sleeps.push(milliseconds); now += milliseconds; } };
  const connection = new DiscordConnection(directory, options);
  return { directory, connection, calls, sleeps, options, setHandler(next: Handler) { current = next; },
    async connect() { current = () => json(account); await connection.connect(token); current = handler; },
    async close() { await connection.disconnect().catch(() => undefined); assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
      assert.ok(basename(directory).startsWith('Ada Discord fixture ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}
const signal = () => new AbortController().signal;

test('Discord credentials remain disconnected until verified and protected, persist and disconnect without a request', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(await f.connection.state(), { connected: false, access: 'read-only' }); assert.equal(f.calls.length, 0);
    await f.connect(); const saved = await readFile(join(f.directory, 'discord.credentials.dpapi'));
    assert.equal(saved.includes(Buffer.from(token)), false); assert.deepEqual(await readdir(f.directory), ['discord.credentials.dpapi']);
    assert.equal((await f.connection.state()).connected, true); assert.ok(!JSON.stringify(await f.connection.state()).includes(token));
    const restarted = new DiscordConnection(f.directory, f.options); assert.equal((await restarted.state()).account!.id, accountId);
    const calls = f.calls.length; await restarted.disconnect(); assert.equal(f.calls.length, calls); assert.equal((await restarted.state()).connected, false);
  } finally { await f.close(); }
});

test('native Windows DPAPI credential save and restart expose no plaintext token', { skip: process.platform !== 'win32' }, async () => {
  const f = await fixture(undefined, true);
  try {
    await f.connect(); const saved = await readFile(join(f.directory, 'discord.credentials.dpapi'));
    assert.equal(saved.includes(Buffer.from(token)), false);
    const restarted = new DiscordConnection(f.directory, f.options); assert.equal((await restarted.state()).account!.id, accountId);
    await restarted.disconnect(); assert.deepEqual(await readdir(f.directory), []);
  } finally { await f.close(); }
});

test('credential protection failure leaves Discord disconnected and does not retain a token', async () => {
  const f = await fixture();
  try {
    const connection = new DiscordConnection(f.directory, { ...f.options, protection: async () => { throw new Error(token); } });
    await assert.rejects(connection.connect(token), error => error instanceof DiscordError && error.code === 'credentials_unavailable' && !error.message.includes(token));
    assert.equal((await connection.state()).connected, false); assert.deepEqual(await readdir(f.directory), ['discord.credentials.disabled']);
    assert.equal((await new DiscordConnection(f.directory, f.options).state()).connected, false);
  } finally { await f.close(); }
});

test('every exposed Discord operation uses a fixed GET route and preserves identity and relationship types', async () => {
  const f = await fixture();
  try {
    await f.connect();
    const responses: unknown[] = [account, [{ id: guildId, name: 'Guild', owner: false }], [{ id: channelId, type: 0, guild_id: guildId, name: 'notes' }],
      [{ id: channelId, type: 1, recipients: [{ id: authorId, username: 'friend' }] }], [1, 2, 3, 4, 5].map((type, index) => ({ id: String(BigInt(authorId) + BigInt(index)), type, user: { id: String(BigInt(authorId) + BigInt(index)), username: `relation${type}` } })),
      [sample()], [sample()], { messages: [[sample()]], total_results: 1 }];
    const requests: DiscordReadRequest[] = [{ action: 'account' }, { action: 'guilds', limit: 1 }, { action: 'channels', guildId }, { action: 'private_channels' }, { action: 'relationships' },
      { action: 'messages', channelId, limit: 1 }, { action: 'message', channelId, messageId }, { action: 'search', scope: 'channel', scopeId: channelId, text: 'note' }];
    for (const request of requests) {
      f.setHandler(() => json(responses.shift())); const result = await f.connection.execute(request, signal());
      assert.equal(result.accountId, accountId); assert.equal(result.access, 'read-only');
      if (result.action === 'account') { assert.ok(!JSON.stringify(result).includes('email')); assert.ok(!JSON.stringify(result).includes('phone')); }
      if (result.action === 'relationships') assert.deepEqual(result.relationships.map(value => value.type), [1, 2, 3, 4, 5]);
      if (result.action === 'guilds') assert.equal(result.nextAfter, guildId);
      if (result.action === 'messages') { assert.equal(result.messages[0]!.id, messageId); assert.equal(result.nextBefore, messageId); }
      const call = f.calls.at(-1)!; assert.equal(call.url.origin, 'https://discord.com'); assert.ok(call.url.pathname.startsWith('/api/v10/'));
      assert.equal(call.init.method, 'GET'); assert.equal(call.init.redirect, 'error'); assert.equal(new Headers(call.init.headers).get('Authorization'), token); assert.equal(call.init.body, undefined);
    }
    assert.equal(f.calls.at(-2)!.url.searchParams.get('around'), messageId);
    assert.ok(f.calls.some(call => call.url.pathname === '/api/v10/users/@me/relationships'));
  } finally { await f.close(); }
});

test('unknown routes, arbitrary fields, malformed IDs and unbounded pages fail before dispatch', async () => {
  const f = await fixture();
  try {
    await f.connect(); const count = f.calls.length;
    const invalid: unknown[] = [{ action: 'send', channelId, text: 'no' }, { action: 'account', token }, { action: 'account', url: 'https://evil.invalid' },
      { action: 'channels', guildId: '../@me' }, { action: 'channels', guildId: '%2e%2e' }, { action: 'channels', guildId: 1234567890123456789 },
      { action: 'messages', channelId, limit: 101 }, { action: 'messages', channelId, before: messageId, after: messageId },
      { action: 'search', scope: 'account', scopeId: accountId, text: 'note' }, { action: 'search', scope: 'guild', scopeId: guildId, text: 'note', offset: 9976 },
      { action: 'search', scope: 'guild', scopeId: guildId, text: 'x'.repeat(1025) }];
    for (const request of invalid) await assert.rejects(f.connection.execute(request as DiscordReadRequest, signal()), error => error instanceof DiscordError && error.code === 'invalid_input');
    assert.equal(f.calls.length, count);
  } finally { await f.close(); }
});

test('neighboring messages, cursor regressions and duplicates cannot substitute for exact records', async () => {
  const f = await fixture();
  try {
    await f.connect(); f.setHandler(() => json([sample(String(BigInt(messageId) - 1n))]));
    await assert.rejects(f.connection.execute({ action: 'message', channelId, messageId }, signal()), /Neighboring messages/);
    f.setHandler(() => json([sample(), sample()]));
    await assert.rejects(f.connection.execute({ action: 'messages', channelId }, signal()), /invalid or oversized/);
    f.setHandler(() => json([sample()]));
    await assert.rejects(f.connection.execute({ action: 'messages', channelId, before: messageId }, signal()), /invalid or oversized/);
    f.setHandler(() => json([])); const empty = await f.connection.execute({ action: 'messages', channelId }, signal());
    assert.ok(empty.coverage.includes('does not prove')); assert.equal(empty.action === 'messages' && empty.nextBefore, null);
  } finally { await f.close(); }
});

test('search reports indexing separately and does not infer completion from short pages or changing counts', async () => {
  const f = await fixture();
  try {
    await f.connect(); f.setHandler(() => json({ retry_after: 0 }, 202));
    const pending = await f.connection.execute({ action: 'search', scope: 'guild', scopeId: guildId, text: 'note' }, signal());
    assert.equal(pending.action === 'search' && pending.indexing, true); assert.equal(pending.action === 'search' && pending.totalResults, null);
    f.setHandler(() => json({ messages: [[{ ...sample(), hit: true }, { ...sample(String(BigInt(messageId) - 1n)), hit: false }]], total_results: 100 }));
    const found = await f.connection.execute({ action: 'search', scope: 'guild', scopeId: guildId, text: 'note', limit: 25 }, signal());
    assert.equal(found.action === 'search' && found.nextOffset, 25); assert.ok(found.coverage.includes('not proof of completion'));
    assert.equal(found.action === 'search' && found.messages[1]!.searchHit, false);
  } finally { await f.close(); }
});

test('real HTTP transport sends only allowlisted GET requests and refuses redirects before forwarding authorization', async () => {
  const f = await fixture(), seen: { method: string | undefined; path: string | undefined; authorization: string | undefined }[] = [];
  let redirect = false;
  const server = createServer((request, response) => {
    seen.push({ method: request.method, path: request.url, authorization: request.headers.authorization });
    if (redirect) { response.writeHead(302, { Location: '/should-never-be-requested' }); response.end(); return; }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(account));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  const connection = new DiscordConnection(f.directory, { ...f.options, fetcher: async (input, init) => {
    const url = new URL(String(input)); assert.equal(url.origin, 'https://discord.com');
    url.protocol = 'http:'; url.host = `127.0.0.1:${address.port}`; return fetch(url, init);
  } });
  try {
    await connection.connect(token); await connection.execute({ action: 'account' }, signal());
    redirect = true; await assert.rejects(connection.execute({ action: 'account' }, signal()), /could not be reached/);
    assert.equal(seen.length, 3); assert.ok(seen.every(request => request.method === 'GET' && request.path === '/api/v10/users/@me' && request.authorization === token));
  } finally { await connection.disconnect(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await f.close(); }
});

test('fractional global rate limits and exhausted buckets delay requests, retries stay bounded', async () => {
  const f = await fixture();
  try {
    await f.connect(); let attempt = 0;
    f.setHandler(() => ++attempt === 1 ? json({ retry_after: .5, global: true }, 429) : json([], 200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset-after': '.75', 'x-ratelimit-bucket': 'bucket' }));
    await f.connection.execute({ action: 'messages', channelId }, signal()); assert.equal(attempt, 2); assert.ok(f.sleeps.includes(500));
    f.setHandler(() => json([])); await f.connection.execute({ action: 'messages', channelId }, signal()); assert.ok(f.sleeps.includes(750));
    const before = f.calls.length; f.setHandler(() => json({ retry_after: .01, global: false }, 429));
    await assert.rejects(f.connection.execute({ action: 'messages', channelId }, signal()), error => error instanceof DiscordError && error.code === 'rate_limited');
    assert.equal(f.calls.length - before, 3);
    f.setHandler(() => json({ retry_after: 60, global: true }, 429));
    await assert.rejects(f.connection.execute({ action: 'messages', channelId }, signal()), /rate limit/);
    const blocked = f.calls.length; await assert.rejects(f.connection.execute({ action: 'relationships' }, signal()), /rate limit/); assert.equal(f.calls.length, blocked);
  } finally { await f.close(); }
});

test('invalid credentials suspend queued reads and restart stays disconnected', async () => {
  const f = await fixture();
  try {
    await f.connect(); f.setHandler(() => json({ message: token }, 401)); const before = f.calls.length;
    const results = await Promise.allSettled([f.connection.execute({ action: 'account' }, signal()), f.connection.execute({ action: 'relationships' }, signal())]);
    assert.ok(results.every(result => result.status === 'rejected')); assert.equal(f.calls.length - before, 1);
    assert.equal((await f.connection.state()).connected, false); assert.deepEqual(await readdir(f.directory), ['discord.credentials.disabled']);
    assert.equal((await new DiscordConnection(f.directory, f.options).state()).connected, false);
    assert.ok(!JSON.stringify(await f.connection.state()).includes(token));
  } finally { await f.close(); }
});

test('errors, redirects, malformed and oversized responses never reflect credentials or follow a new origin', async () => {
  const f = await fixture();
  try {
    await f.connect();
    const handlers: Handler[] = [() => { throw new Error(token); }, () => new Response(token, { status: 403 }), () => new Response(token, { status: 500 }),
      () => new Response(token, { status: 302, headers: { Location: 'https://evil.invalid' } }), () => new Response('{' + token), () => new Response('x'.repeat(8 * 1024 * 1024 + 1))];
    for (const handler of handlers) {
      f.setHandler(handler); await assert.rejects(f.connection.execute({ action: 'account' }, signal()), error => error instanceof DiscordError && !error.message.includes(token));
    }
    f.setHandler(() => json({ ...account, username: token, global_name: token, ignored: token }));
    const echoed = await f.connection.execute({ action: 'account' }, signal()); assert.equal(JSON.stringify(echoed).includes(token), false);
    assert.ok(f.calls.every(call => call.url.origin === 'https://discord.com'));
  } finally { await f.close(); }
});

test('cancellation and disconnect discard in-flight responses without saving credentials or returning content', async () => {
  const f = await fixture();
  try {
    await f.connect(); const controller = new AbortController(); controller.abort(new Error(token));
    const before = f.calls.length; await assert.rejects(f.connection.execute({ action: 'account' }, controller.signal), /cancelled/); assert.equal(f.calls.length, before);
    let release!: (response: Response) => void, started!: () => void;
    const ready = new Promise<void>(resolve => { started = resolve; });
    f.setHandler(() => new Promise<Response>(resolve => { release = resolve; started(); }));
    const read = f.connection.execute({ action: 'messages', channelId }, signal()); const rejected = assert.rejects(read, /connection changed/);
    await ready; await f.connection.disconnect(); release(json([sample()])); await rejected;
    assert.equal((await f.connection.state()).connected, false);
  } finally { await f.close(); }
});

test('explicit capture deduplicates stable identity, retains edits and checks authority before each local write', async () => {
  const f = await fixture(), store = new ConversationStore(join(f.directory, 'ada.sqlite'));
  const persistence = { knowledge: async (method: string, ...args: unknown[]) => Reflect.apply(store.knowledge[method as keyof typeof store.knowledge], store.knowledge, args) } as Pick<Persistence, 'knowledge'>;
  try {
    await f.connect(); let content = 'A note.', signature = 'first';
    f.setHandler(() => json([{ ...sample(messageId, content), attachments: [{ id: '1000000000000000005', filename: 'notes.txt', size: 3, url: `https://cdn.discordapp.com/attachments/file?signature=${signature}` }] }]));
    const first = await f.connection.capture({ channelId, messageIds: [messageId] }, persistence, signal());
    signature = 'second'; const repeated = await f.connection.capture({ channelId, messageIds: [messageId] }, persistence, signal());
    assert.equal(repeated.captured[0]!.revisionId, first.captured[0]!.revisionId);
    content = 'A corrected note.'; const edited = await f.connection.capture({ channelId, messageIds: [messageId] }, persistence, signal());
    assert.equal(edited.captured[0]!.recordId, first.captured[0]!.recordId); assert.notEqual(edited.captured[0]!.revisionId, first.captured[0]!.revisionId);
    assert.equal(store.knowledge.history(first.captured[0]!.recordId).length, 2);
    const retained = store.knowledge.inspect(first.captured[0]!.recordId)!; assert.equal(retained.origin, 'import');
    assert.ok(!JSON.stringify(retained).includes('signature='));
    content = 'Must not commit.'; await assert.rejects(f.connection.capture({ channelId, messageIds: [messageId] }, persistence, signal(), async () => false), /authority changed/);
    assert.equal(store.knowledge.history(first.captured[0]!.recordId).length, 2);
    const deletion = store.deletionPlan([retained.recordId]); store.eraseKnowledge(randomUUID(), deletion.roots, deletion.fingerprint);
    await assert.rejects(f.connection.capture({ channelId, messageIds: [messageId] }, persistence, signal()), /deleted/);
    assert.ok(!f.calls.some(call => call.url.host.includes('cdn')));
  } finally { store.close(); await f.close(); }
});
