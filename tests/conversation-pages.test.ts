import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { createServer, type ServerResponse } from 'node:http';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import type { ConversationEvent } from '../packages/protocol/src/index.ts';
import { ConversationStore } from '../apps/server/src/store.ts';
import { mergeConversationPage, mergeEvent, type InputAcceptedEvent, type Snapshot } from '../packages/protocol/src/index.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';

test('desktop paging restores unsafe old dismissals while preserving terminal history filters', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada active pages ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  try {
    const add = (content: string) => store.accept({ version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content });
    const done = add('Finished note.');
    const request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: done.content }], tools: [] });
    store.interpretation.prepare(done.commandId, request); store.interpretation.commit(done.commandId, request.id, []);
    const active = add('Keep the source of ongoing work.');
    const activeRequest = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: active.content }], tools: [] });
    store.interpretation.prepare(active.commandId, activeRequest);
    store.interpretation.commit(active.commandId, activeRequest.id, [{ kind: 'start', goal: 'Ongoing task', span: { start: 0, end: active.content.length, quote: active.content } }]);
    const pending = add('Still waiting for interpretation.');
    const excluded = [done.commandId, active.commandId, pending.commandId];
    assert.deepEqual(store.snapshot({ limit: 100, excluded }).messages, [], 'Explicit generic exclusions retain their existing behavior.');
    const page = store.snapshot({ limit: 100, excluded, preserveActive: true });
    assert.deepEqual(page.messages.map(message => message.commandId), [active.commandId, pending.commandId]);
    assert.deepEqual(store.snapshot({ limit: 100, included: excluded }).messages.map(message => message.commandId), excluded);
    assert.throws(() => store.snapshot({ limit: 100, preserveActive: 'yes' as never }), /Invalid conversation page/);
  } finally {
    store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('dismissed search finds older input and reply text with bounded matching pages', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada dismissed search ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  try {
    const ids: string[] = [];
    for (let index = 0; index < 105; index++) {
      const commandId = randomUUID(); ids.push(commandId);
      const content = index === 0 ? 'The old Minecraft screenshot' : `Unrelated message ${index}`;
      store.accept({ version: 1, conversationId: 'main', commandId, content });
      {
        const request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content }], tools: [] });
        store.interpretation.prepare(commandId, request);
        store.interpretation.commit(commandId, request.id, index === 1 ? [{ kind: 'reply', text: 'Your Minecraft image is ready.', span: { start: 0, end: content.length, quote: content } }] : []);
      }
    }
    assert.equal(store.snapshot({ limit: 100, included: ids }).messages.some(message => message.commandId === ids[0]), false);
    const result = store.snapshot({ limit: 1, included: ids, query: 'MINECRAFT' });
    assert.equal(result.messages[0]?.commandId, ids[1]);
    assert.ok(result.history?.olderCursor);
    assert.equal(store.snapshot({ limit: 1, included: ids, query: 'Minecraft', before: result.history!.olderCursor! }).messages[0]?.commandId, ids[0]);
    assert.equal(store.snapshot({ limit: 100, included: [ids[0]!], query: 'Minecraft' }).messages.length, 1);
    assert.equal(store.snapshot({ limit: 100, included: [], query: 'Minecraft' }).messages.length, 0);
    assert.equal(store.snapshot({ limit: 100, included: ids, query: '%' }).messages.length, 0, 'Search treats SQL wildcard characters literally.');
    assert.throws(() => store.snapshot({ limit: 100, query: 'x'.repeat(501) }), /Invalid conversation page/);
  } finally { store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('live replies survive deferred page responses and a failed latest request preserves history mode', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada history races '));
  const input = (sequence: number): InputAcceptedEvent => ({ sequence, commandId: `input-${sequence}`, receivedAt: new Date().toISOString(), kind: 'input.accepted', content: `Input ${sequence}`, handling: 'pending' });
  const recent: Snapshot = { version: 1, sequence: 400, messages: Array.from({ length: 100 }, (_, index) => input(301 + index)), history: { olderCursor: 301, pageSize: 100 } };
  let events: ServerResponse | undefined, held: ServerResponse | undefined, pageCount = 0, failLatest = false;
  const server = createServer((request, response) => {
    if (request.url?.startsWith('/v1/events?')) { events = response; response.writeHead(200, { 'Content-Type': 'text/event-stream' }); response.write(': connected\n\n'); return; }
    if (request.url === '/v1/conversation/page') {
      let body = ''; request.on('data', data => { body += data; }); request.on('end', () => {
        const page = JSON.parse(body); pageCount++;
        if (page.before) { held = response; return; }
        if (failLatest) { response.writeHead(503); response.end(); return; }
        response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify(recent));
      }); return;
    }
    response.end('{}');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as import('node:net').AddressInfo).port;
  const local = new LocalStateStore(join(directory, 'local.json')); await local.load();
  const client = new ConversationClient(local, async () => ({ version: 1, port, token: 'fixture', instanceId: 'fixture', pid: process.pid }));
  async function until(predicate: () => boolean) { for (let i = 0; !predicate(); i++) { assert.ok(i < 500, 'Expected live state'); await new Promise(resolve => setTimeout(resolve, 10)); } }
  try {
    client.start(); await until(() => !!events && client.state().connection === 'connected');
    const request = client.olderConversation(); await until(() => !!held);
    const oldReply: ConversationEvent = { kind: 'input.handled', sequence: 401, handling: { commandId: 'input-250', revision: 4, status: 'handled', consequences: [], taskIds: [] } };
    events!.write(`data: ${JSON.stringify(oldReply)}\n\n`); await until(() => client.state().snapshot.sequence === 401);
    held!.end(JSON.stringify({ ...recent, messages: Array.from({ length: 100 }, (_, index) => input(201 + index)), handling: [{ ...oldReply.handling, revision: 3, status: 'interpreting' }], history: { olderCursor: 201, pageSize: 100 } })); held = undefined;
    await request;
    assert.equal(client.state().snapshot.handling?.find(item => item.commandId === 'input-250')?.revision, 4);
    // Fill the window, then load another page so the latest rows leave the window.
    for (const before of [201, 101]) {
      const pending = client.olderConversation(); await until(() => !!held);
      held!.end(JSON.stringify({ ...recent, messages: Array.from({ length: 100 }, (_, index) => input(before - 100 + index)), history: { olderCursor: before - 100, pageSize: 100 } })); held = undefined; await pending;
    }
    assert.equal(client.state().snapshot.history?.awayFromLatest, true);
    failLatest = true; await assert.rejects(client.latestConversation(), /unavailable/);
    assert.equal(client.state().snapshot.history?.awayFromLatest, true);
    events!.write(`data: ${JSON.stringify(input(402))}\n\n`); await until(() => client.state().snapshot.sequence === 402);
    assert.equal(client.state().snapshot.messages.some(message => message.sequence === 402), false);
    assert.ok(pageCount >= 5);
    failLatest = false;
    const historyIds = client.state().snapshot.messages.map(message => message.commandId);
    events!.end(); await until(() => client.state().connection !== 'connected');
    let loaded = 0;
    while (loaded < 3) {
      await until(() => !!held); const before = 301 - loaded * 100;
      held!.end(JSON.stringify({ ...recent, messages: Array.from({ length: 100 }, (_, index) => input(before - 100 + index)), history: { olderCursor: before - 100, pageSize: 100 } })); held = undefined; loaded++;
    }
    await until(() => client.state().connection === 'connected');
    assert.deepEqual(client.state().snapshot.messages.map(message => message.commandId), historyIds, 'Reconnect refreshes the visible history window instead of jumping to the newest messages.');
    assert.equal(client.state().snapshot.history?.awayFromLatest, true);
  } finally { await client.dispose(); events?.end(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(directory, { recursive: true, force: true }); }
});

test('100, 1000 and 10000 inputs use bounded stable conversation pages with matched handling', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada conversation pages ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  const saved: InputAcceptedEvent[] = [], metrics = [];
  try {
    for (const count of [100, 1000, 10_000]) {
      while (saved.length < count) saved.push(store.accept({ version: 1, conversationId: 'main', commandId: randomUUID(), content: `Input ${saved.length}, café and 日本語.` }));
      const start = performance.now(), page = store.snapshot({ limit: 100 });
      metrics.push({ retained: count, pageBytes: Buffer.byteLength(JSON.stringify(page)), elapsedMs: Number((performance.now() - start).toFixed(2)) });
      assert.equal(page.messages.length, 100); assert.equal(page.handling?.length, 100);
      assert.equal(page.messages.at(-1)?.commandId, saved.at(-1)?.commandId);
      assert.equal(page.history?.olderCursor === null, count === 100);
      assert.ok(page.handling?.every(item => page.messages.some(message => message.commandId === item.commandId)));
    }
    const page = store.snapshot({ limit: 100 }), before = page.history!.olderCursor!;
    const newInput = store.accept({ version: 1, conversationId: 'main', commandId: randomUUID(), content: 'A new live input during pagination.' });
    const older = store.snapshot({ limit: 100, before });
    assert.equal(mergeConversationPage(page, older).history?.awayFromLatest, true, 'The first earlier page leaves latest mode before the retained window reaches its limit.');
    assert.equal(older.messages.length, 100); assert.equal(older.tasks, undefined);
    assert.ok(older.messages.every(message => message.sequence < before));
    assert.equal(older.messages.some(message => message.commandId === newInput.commandId), false);
    assert.equal(new Set([...page.messages, ...older.messages].map(message => message.commandId)).size, 200);
    const excluded = saved.slice(-120).map(message => message.commandId), filtered = store.snapshot({ limit: 100, excluded });
    assert.equal(filtered.messages.length, 100); assert.ok(filtered.messages.every(message => !excluded.includes(message.commandId)));
    const dismissed = store.snapshot({ limit: 100, included: excluded });
    assert.equal(dismissed.messages.length, 100); assert.ok(dismissed.messages.every(message => excluded.includes(message.commandId)));
    assert.equal(store.snapshot({ limit: 100, included: [] }).messages.length, 0);
    const earlierDismissed = store.snapshot({ limit: 100, included: excluded, before: dismissed.history!.olderCursor! });
    assert.equal(earlierDismissed.messages.length, 20);
    assert.ok(earlierDismissed.messages.every(message => !dismissed.messages.some(recent => recent.commandId === message.commandId)));
    const doomed = older.messages[20]!, root = store.knowledge.input(doomed.commandId)!.source.recordId;
    const deletion = store.deletionPlan([root]); store.eraseKnowledge(randomUUID(), [root], deletion.fingerprint);
    assert.equal(store.snapshot({ limit: 100, before }).messages.some(message => message.commandId === doomed.commandId), false);
    assert.throws(() => store.snapshot({ limit: 101 }), /Invalid conversation page/);
    assert.throws(() => store.snapshot({ limit: 100, included: [1] as never }), /Invalid conversation page/);
    assert.throws(() => store.snapshot(null as never), /Invalid conversation page/);
    console.log(JSON.stringify({ conversationPages: metrics }));
  } finally { store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});

test('history merging retains current replies, excludes erased inputs and bounds the rendered window', () => {
  const input = (sequence: number): InputAcceptedEvent => ({ sequence, commandId: `input-${sequence}`, receivedAt: new Date().toISOString(), kind: 'input.accepted', content: `Input ${sequence}`, handling: 'pending' });
  const current: Snapshot = { version: 1, sequence: 1200, messages: Array.from({ length: 300 }, (_, index) => input(701 + index)), deletedInputs: ['input-699'],
    handling: [{ commandId: 'input-750', revision: 3, status: 'handled', consequences: [], taskIds: [] }], history: { olderCursor: 701, pageSize: 100 } };
  const older: Snapshot = { version: 1, sequence: 1250, messages: Array.from({ length: 100 }, (_, index) => input(601 + index)), history: { olderCursor: 601, pageSize: 100 } };
  const result = mergeConversationPage(current, older);
  assert.equal(result.messages.length, 300); assert.equal(result.sequence, 1200);
  assert.equal(result.history?.awayFromLatest, true); assert.equal(result.messages[0]?.sequence, 601);
  assert.equal(result.messages.some(message => message.commandId === 'input-699'), false);
  const updated = mergeEvent(result, input(1201));
  assert.equal(updated.messages.length, 300); assert.equal(updated.messages.at(-1)?.sequence, result.messages.at(-1)?.sequence);
  assert.equal(updated.sequence, 1201);
  const unrelated = mergeEvent(updated, { kind: 'input.handled', sequence: 1202, handling: { commandId: 'input-1201', revision: 1, status: 'interpreting', consequences: [], taskIds: [] } });
  assert.equal(unrelated.handling?.length, updated.handling?.length);
});
