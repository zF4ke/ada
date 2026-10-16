import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { startServer } from '../apps/server/src/http.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';
import { ConversationClient } from '../apps/desktop/src/conversation.ts';
import { ensureServer } from '../apps/desktop/src/connection.ts';
import { mergeEvent, type InputCommand } from '../packages/protocol/src/index.ts';

const command = (content = 'Keep the original\n  spacing, café and 日本語.') : InputCommand => ({ version: 1, commandId: randomUUID(), conversationId: 'main', content });
async function temporary() { return mkdtemp(join(tmpdir(), 'Ada continuity café ')); }
async function removeTemporary(directory: string) {
  assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
  assert.ok(basename(directory).startsWith('Ada continuity café '));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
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
    database.pragma('foreign_keys = ON');
    assert.throws(() => database.prepare("UPDATE input_command SET source_revision_id='missing'").run(), /FOREIGN KEY/);
    store.accept(command('Independent source'));
    const records = database.prepare('SELECT record_id,current_revision_id FROM knowledge_record').all() as { record_id: string; current_revision_id: string }[];
    assert.throws(() => database.prepare('UPDATE knowledge_record SET current_revision_id=? WHERE record_id=?').run(records[1]!.current_revision_id, records[0]!.record_id), /FOREIGN KEY/);
    assert.throws(() => database.prepare("UPDATE payload SET deleted_at='now' WHERE inline_text IS NOT NULL").run(), /CHECK/);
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

test('new offline input is delivered once after a server replacement', async () => {
  const directory = await temporary();
  let server = await startServer(directory);
  let online = true;
  const local = new LocalStateStore(join(directory, 'desktop', 'input.json')); await local.load();
  const client = new ConversationClient(local, async () => {
    if (!online) throw new Error('offline');
    return server.connection;
  });
  try {
    client.start();
    await until(() => client.state().connection === 'connected');
    await client.submit('Before interruption');
    await until(() => client.state().snapshot.messages.length === 1);
    online = false;
    await server.close();
    await until(() => client.state().connection === 'disconnected');
    await local.saveDraft('While offline');
    await client.submit('While offline');
    assert.equal(client.state().local.outbox.length, 1);
    server = await startServer(directory);
    online = true;
    await until(() => client.state().snapshot.messages.length === 2 && client.state().local.outbox.length === 0);
    assert.deepEqual(client.state().snapshot.messages.map(message => message.content), ['Before interruption', 'While offline']);
  } finally { await client.dispose(); await server.close(); await removeTemporary(directory); }
});

test('desktop keeps reconnecting after more than three failed attempts', async () => {
  const directory = await temporary(), server = await startServer(directory);
  const local = new LocalStateStore(join(directory, 'desktop', 'input.json')); await local.load();
  let calls = 0;
  const client = new ConversationClient(local, async () => {
    if (++calls <= 4) { assert.equal(client.state().connection, 'connecting', 'Cold startup stays in a loading state'); throw new Error('offline'); }
    return server.connection;
  }, () => 1);
  try {
    await client.submit('Saved while offline'); client.start();
    await until(() => client.state().connection === 'connected' && client.state().local.outbox.length === 0);
    assert.equal(calls, 5);
    assert.equal(client.state().snapshot.messages[0]?.content, 'Saved while offline');
  } finally { await client.dispose(); await server.close(); await removeTemporary(directory); }
});

test('simultaneous desktop starts share one OS-owned standalone coordinator', async () => {
  const directory = await temporary();
  let serverPid: number | undefined;
  try {
    const entry = join(__dirname, '..', 'server', 'main.cjs');
    const [first, second] = await Promise.all([
      ensureServer(directory, process.execPath, entry),
      ensureServer(directory, process.execPath, entry),
    ]);
    serverPid = first.pid;
    assert.equal(first.instanceId, second.instanceId);
    assert.equal(first.pid, second.pid);
    assert.equal((await ensureServer(directory, process.execPath, entry)).instanceId, first.instanceId);
  } finally {
    if (serverPid) process.kill(serverPid);
    await removeTemporary(directory);
  }
});

test('desktop allows a selected code runtime to finish cold startup beyond eight seconds', { timeout: 20000 }, async () => {
  const directory = await temporary(), entry = join(directory, 'delayed-server.cjs');
  let serverPid: number | undefined;
  try {
    await mkdir(join(directory, 'runtime-releases'));
    await writeFile(join(directory, 'runtime-releases', 'active.json'), JSON.stringify({ version: 1, current: { id: randomUUID(), hash: 'a'.repeat(64) }, previous: null }));
    await writeFile(entry, `const {createServer}=require('node:http'); const {writeFileSync}=require('node:fs'); const {join}=require('node:path');
      writeFileSync(join(process.argv[2],'fixture.pid'),String(process.pid));
      setTimeout(()=>{ const server=createServer((req,res)=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify({instanceId:'delayed'}));});
      server.listen(0,'127.0.0.1',()=>writeFileSync(join(process.argv[2],'connection.json'),JSON.stringify({version:1,port:server.address().port,token:'a'.repeat(64),instanceId:'delayed',pid:process.pid}))); },8500);`);
    const connection = await ensureServer(directory, process.execPath, entry);
    serverPid = connection.pid;
    assert.equal(connection.instanceId, 'delayed');
  } finally {
    serverPid ??= Number(await readFile(join(directory, 'fixture.pid'), 'utf8').catch(() => '0'));
    if (serverPid) process.kill(serverPid);
    await removeTemporary(directory);
  }
});

test('failed draft persistence blocks flush, and later successful writes preserve that draft', async () => {
  const directory = await temporary();
  const drafts = join(directory, 'drafts'), savedDrafts = join(directory, 'saved-drafts');
  const path = join(drafts, 'input.json');
  const local = new LocalStateStore(path); await local.load();
  try {
    await local.saveDraft('Original draft');
    const originalBytes = await readFile(path);
    await rename(drafts, savedDrafts); await writeFile(drafts, 'Block writes inside this directory.');
    const write = local.saveDraft('New draft that must not vanish');
    await assert.rejects(write);
    await assert.rejects(local.flush());
    assert.deepEqual(await readFile(join(savedDrafts, 'input.json')), originalBytes);
    await rm(drafts); await rename(savedDrafts, drafts);
    await local.acknowledge(new Set()); // Unrelated successful persistence must include the latest draft.
    await local.flush();
    assert.equal(JSON.parse(await readFile(path, 'utf8')).draft, 'New draft that must not vanish');
    const latestBytes = await readFile(path);
    await rename(drafts, savedDrafts); await writeFile(drafts, 'Block writes inside this directory.');
    await assert.rejects(local.submit('New draft that must not vanish'));
    await assert.rejects(local.flush());
    assert.deepEqual(await readFile(join(savedDrafts, 'input.json')), latestBytes);
    await rm(drafts); await rename(savedDrafts, drafts);
    await local.acknowledge(new Set());
    assert.equal(local.read().draft, 'New draft that must not vanish');
    assert.equal(local.read().outbox.length, 0, 'A failed submit must not become a second queued command on retry');
    assert.equal(JSON.parse(await readFile(path, 'utf8')).outbox.length, 0);
  } finally { await removeTemporary(directory); }
});

test('separate outages after healthy sessions each receive a fresh reconnect budget', async context => {
  const directory = await temporary();
  let server = await startServer(directory);
  const local = new LocalStateStore(join(directory, 'desktop', 'input.json')); await local.load();
  const client = new ConversationClient(local, async () => server.connection);
  const realNow = Date.now.bind(Date);
  let elapsed = 0;
  context.mock.method(Date, 'now', () => realNow() + elapsed);
  try {
    client.start();
    for (let round = 0; round < 4; round++) {
      await until(() => client.state().connection === 'connected');
      await client.submit(`Session ${round}`);
      await until(() => client.state().snapshot.messages.length === round + 1 && client.state().local.outbox.length === 0);
      elapsed += 60_000; // A healthy minute; no wall-clock wait needed.
      await server.close();
      await until(() => client.state().connection === 'disconnected');
      server = await startServer(directory);
    }
    await until(() => client.state().connection === 'connected');
    assert.equal(client.state().snapshot.messages.length, 4);
  } finally { await client.dispose(); await server.close(); await removeTemporary(directory); }
});

test('memory pages return bounded summaries and load full records separately', async () => {
  const directory = await temporary();
  const store = new ConversationStore(join(directory, 'ada.sqlite'));
  for (let index = 0; index < 45; index++) store.accept(command(`Record ${index}: ${'x'.repeat(2000)}`));
  store.close();
  const server = await startServer(directory);
  const local = new LocalStateStore(join(directory, 'desktop', 'input.json')); await local.load();
  const client = new ConversationClient(local, async () => server.connection);
  try {
    client.start(); await until(() => client.state().connection === 'connected');
    const first = await client.browseKnowledge('');
    assert.equal(first.records.length, 40); assert.ok(first.nextCursor);
    assert.ok(first.records.every(record => record.label.length <= 141 && !('content' in record)));
    const second = await client.browseKnowledge('', '', first.nextCursor!);
    assert.equal(second.records.length, 5); assert.equal(second.nextCursor, null);
    assert.ok(second.records.every(record => !first.records.some(previous => previous.recordId === record.recordId)));
    const detail = await client.knowledgeRecord(first.records[0]!.recordId, first.records[0]!.revisionId);
    assert.ok(detail.content.kind === 'source' && detail.content.text.length > 2000);
  } finally { await client.dispose(); await server.close(); await removeTemporary(directory); }
});

test('a queued question answer survives reopening local state', async () => {
  const directory = await temporary(), path = join(directory, 'input.json');
  try {
    const local = new LocalStateStore(path); await local.load();
    const answer = { kind: 'answer' as const, commandId: randomUUID(), taskId: randomUUID(), revision: 3, questionId: randomUUID(), answer: { selections: ['Chat', 'Memory'], text: 'Keep the draft.' } };
    await local.change(state => ({ ...state, controls: [{ command: answer }] }));
    const reopened = new LocalStateStore(path); await reopened.load();
    assert.deepEqual(reopened.read().controls, [{ command: answer }]);
  } finally { await removeTemporary(directory); }
});
