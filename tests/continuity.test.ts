import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { startServer } from '../apps/server/src/http.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';
import { mergeEvent, type InputCommand } from '../packages/protocol/src/index.ts';

const command = (content = 'Keep the original\n  spacing, café and 日本語.') : InputCommand => ({ version: 1, commandId: randomUUID(), conversationId: 'main', content });
async function temporary() { return mkdtemp(join(tmpdir(), 'Ada continuity café ')); }
async function removeTemporary(directory: string) {
  assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('Ada continuity café '));
  await rm(directory, { recursive: true, force: true });
}
async function until(predicate: () => boolean, timeout = 5000) {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error('Expected state did not arrive.');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}

test('receipt is atomic, retry-stable, and survives closing the actual SQLite database', async () => {
  const directory = await temporary();
  const path = join(directory, 'ada.sqlite');
  const input = command();
  let store = new ConversationStore(path);
  try {
    assert.equal(store.runtime.sqlite, '3.53.4');
    assert.equal(store.runtime.vector, 'v0.1.9');
    assert.equal(store.runtime.foreignKeys, true);
    assert.equal(store.runtime.journal, 'wal');
    const receipt = store.accept(input);
    assert.deepEqual(store.accept(input), receipt);
    assert.throws(() => store.accept({ ...input, content: 'Different' }), /identity/);
    assert.equal(store.snapshot().messages.length, 1);
    store.close();
    store = new ConversationStore(path);
    assert.deepEqual(store.accept(input), receipt);
    assert.equal(store.snapshot().messages[0]?.content, input.content);
    const database = new Database(path);
    assert.equal((database.prepare('SELECT count(*) AS n FROM knowledge_record').get() as { n: number }).n, 1);
    assert.deepEqual(database.pragma('foreign_key_check'), []);
    database.close();
  } finally { store.close(); await removeTemporary(directory); }
});

test('an event insertion failure rolls back the input, original source, and memory change', async () => {
  const directory = await temporary();
  const path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path);
  const observer = new Database(path);
  try {
    observer.exec("CREATE TRIGGER fail_event BEFORE INSERT ON client_event BEGIN SELECT RAISE(ABORT,'injected commit failure'); END");
    assert.throws(() => store.accept(command()), /injected/);
    for (const table of ['input_command','knowledge_record','knowledge_revision','payload','memory_change','client_event']) {
      assert.equal((observer.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n, 0);
    }
    observer.exec('DROP TRIGGER fail_event');
    store.accept(command());
    assert.equal(store.snapshot().messages.length, 1);
  } finally { observer.close(); store.close(); await removeTemporary(directory); }
});

test('real HTTP and worker preserve receipts after a lost response and replay events from a cursor', async () => {
  const directory = await temporary();
  let server = await startServer(directory);
  const request = (path: string, options: RequestInit = {}) => fetch(`http://127.0.0.1:${server.connection.port}${path}`, { ...options, headers: { Authorization: `Bearer ${server.connection.token}`, ...options.headers } });
  const post = (input: InputCommand) => request('/v1/input', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  try {
    const unauthenticated = await fetch(`http://127.0.0.1:${server.connection.port}/v1/conversation`);
    assert.equal(unauthenticated.status, 401);
    assert.equal((await request('/v1/conversation', { headers: { Origin: 'https://example.com' } })).status, 401);
    const input = command();
    const first = await post(input);
    await first.body?.cancel(); // Server committed; the caller did not retain its receipt.
    const recovered = await (await post(input)).json();
    assert.equal((await post({ ...input, content: 'conflict' })).status, 409);
    await server.close();
    server = await startServer(directory);
    assert.deepEqual(await (await post(input)).json(), recovered);
    const snapshot = await (await request('/v1/conversation')).json() as { messages: unknown[]; sequence: number };
    assert.equal(snapshot.messages.length, 1);
    const abort = new AbortController();
    const events = await request(`/v1/events?after=${snapshot.sequence}`, { signal: abort.signal });
    const reader = events.body!.getReader();
    const second = command('Second input');
    await post(second);
    const frame = new TextDecoder().decode((await reader.read()).value);
    assert.match(frame, /Second input/);
    assert.doesNotMatch(frame, /Keep the original/);
    abort.abort();
    await reader.cancel().catch(() => undefined);
    assert.equal((await request('/v1/events?after=999999')).status, 409);
    assert.equal((await post({ ...command(), content: '' })).status, 400);
  } finally { await server.close(); await removeTemporary(directory); }
});

test('draft and pending identity survive client replacement, including Unicode paths and corrupt state', async () => {
  const directory = await temporary();
  const path = join(directory, 'desktop', 'input.json');
  try {
    const local = new LocalStateStore(path); await local.load();
    await local.saveDraft('A thought');
    await local.submit('A thought');
    const id = local.read().outbox[0]?.command.commandId;
    await local.saveDraft('Next unfinished thought');
    const reopened = new LocalStateStore(path); await reopened.load();
    assert.equal(reopened.read().draft, 'Next unfinished thought');
    assert.equal(reopened.read().outbox[0]?.command.commandId, id);
    await Promise.all([reopened.saveDraft('one'), reopened.saveDraft('two'), reopened.saveDraft('three')]);
    const final = new LocalStateStore(path); await final.load();
    assert.equal(final.read().draft, 'three');
    await writeFile(path, '{broken');
    await assert.rejects(new LocalStateStore(path).load());
    assert.equal(await readFile(path, 'utf8'), '{broken');
  } finally { await removeTemporary(directory); }
});

test('desktop outbox reconnects, removes acknowledged entries, and deduplicates HTTP/SSE echoes', async () => {
  const directory = await temporary();
  const server = await startServer(directory);
  const local = new LocalStateStore(join(directory, 'desktop', 'input.json')); await local.load();
  const client = new ConversationClient(local, async () => server.connection);
  try {
    await local.saveDraft('Waiting offline');
    await client.submit('Waiting offline');
    assert.equal(client.state().local.outbox.length, 1);
    client.start();
    await until(() => client.state().snapshot.messages.length === 1 && client.state().local.outbox.length === 0);
    await client.submit('Another message');
    await until(() => client.state().snapshot.messages.length === 2 && client.state().local.outbox.length === 0);
    const snapshot = client.state().snapshot;
    assert.deepEqual(mergeEvent(snapshot, snapshot.messages[0]!), snapshot);
    assert.equal(new Set(snapshot.messages.map(entry => entry.commandId)).size, 2);
  } finally { await client.dispose(); await server.close(); await removeTemporary(directory); }
});
