import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import type { Persistence } from '../apps/server/src/persistence.ts';
import { LocalThreadHistory } from '../apps/server/src/thread-history/service.ts';
import { LocalThreadIngestion } from '../apps/server/src/thread-history/ingestion.ts';
import { threadHistoryRoute } from '../apps/server/src/thread-history/routes.ts';
import { importExternalThread } from '../apps/server/src/thread-history/import-tool.ts';
import { randomUUID } from 'node:crypto';

async function fixture(work: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
  const f = await setup();
  try { await work(f); } finally { f.t3.close(); f.observer.close(); f.store.close(); await rm(f.directory, { recursive: true, force: true }); }
}
async function setup() {
  const directory = await mkdtemp(join(tmpdir(), 'ada-thread-ingestion-'));
  const t3 = new Database(join(directory, 't3.sqlite'));
  t3.exec(`CREATE TABLE projection_projects(project_id TEXT,title TEXT,workspace_root TEXT,deleted_at TEXT);
    CREATE TABLE projection_threads(thread_id TEXT,project_id TEXT,title TEXT,created_at TEXT,updated_at TEXT,deleted_at TEXT);
    CREATE TABLE projection_thread_sessions(thread_id TEXT,provider_name TEXT,provider_thread_id TEXT);
    CREATE TABLE provider_session_runtime(thread_id TEXT,provider_name TEXT,resume_cursor_json TEXT);
    CREATE TABLE projection_thread_messages(message_id TEXT,thread_id TEXT,role TEXT,text TEXT,is_streaming INTEGER,created_at TEXT);
    INSERT INTO projection_projects VALUES('p','Ada','C:/projects/ada',NULL);
    INSERT INTO projection_threads VALUES('thread','p','Improve question alerts','2026-10-15T00:00:00Z','2026-10-15T00:00:00Z',NULL);`);
  const store = new ConversationStore(join(directory, 'ada.sqlite'));
  const observer = new Database(join(directory, 'ada.sqlite'), { readonly: true });
  const persistence: Pick<Persistence, 'knowledge' | 'search'> = {
    knowledge: async (method, ...args) => Reflect.apply(store.knowledge[method], store.knowledge, args),
    search: async (method, ...args) => Reflect.apply(store.search[method], store.search, args),
  };
  const history = new LocalThreadHistory({ t3Database: join(directory, 't3.sqlite'), codexDatabase: join(directory, 'missing.sqlite'), codexHistoryDatabase: join(directory, 'missing-history.sqlite') });
  let changes = 0;
  const ingestion = new LocalThreadIngestion(persistence, history, () => changes++);
  const add = (id: string, text: string, role = 'user') => t3.prepare('INSERT INTO projection_thread_messages VALUES(?,?,?,?,?,?)').run(id, 'thread', role, text, 0, '2026-10-15T00:00:00Z');
  const count = (table: string) => (observer.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  return { directory, t3, store, observer, persistence, history, ingestion, add, count, changes: () => changes };
}

function admittedImport(f: Awaited<ReturnType<typeof setup>>) {
  const owner = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Import useful saved conversation context.' } });
  const taskId = randomUUID();
  f.store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), model: 'fixture', goal: 'Import useful saved conversation context.' });
  const claim = f.store.work.claim()!;
  const offer = f.store.context.offer(taskId, claim.revision, { text: 'conversation context', directIds: [owner.recordId] });
  const activation = f.store.context.accept(taskId, { offerId: offer.id, gaps: [], exclusions: [],
    selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Original owner request' })),
    reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'irrelevant', reason: 'No earlier material changes this fixture request.' })) });
  const attemptId = randomUUID();
  f.store.work.admit(claim, { id: randomUUID(), adapter: 'import_external_thread', effectKey: randomUUID(),
    request: { provider: 't3code', id: 'thread' }, resources: [{ key: 'knowledge/thread-history', mode: 'write' }], activationId: activation.id }, attemptId);
  return { claim, attemptId, activation };
}

test('thread previews stay read-only; imports preserve roles, provenance, search and source identities', async () => fixture(async f => {
  f.add('u', 'Please fix question sounds.'); f.add('a', 'I found a missing waiting-state notification.', 'assistant');
  assert.equal(f.ingestion.preview('t3code', { since: '2026-10-14T00:00:00Z' }).threads.length, 1);
  assert.equal(f.ingestion.page('t3code', 'thread').records.length, 2);
  assert.equal(f.count('knowledge_record'), 0);
  const imported = await f.ingestion.importPage('t3code', 'thread');
  assert.equal(imported.imported, 2); assert.equal(imported.unchanged, 0); assert.equal(imported.nextCursor, null);
  assert.equal(f.count('task'), 0); assert.equal(f.count('input_command'), 0); assert.equal(f.count('knowledge_search_record'), 2);
  assert.equal(f.changes(), 1);
  const source = f.store.knowledge.sourceIdentity('local-thread-history/t3code', 'thread/u');
  assert.equal(source?.origin, 'import'); assert.equal(source?.content.kind, 'source');
  if (source?.content.kind !== 'source') throw Error('Expected retained original source.');
  assert.equal(source.content.author, 't3code:user'); assert.equal(source.content.occurredAt, '2026-10-15T00:00:00Z');
  assert.match(source.content.text, /historical message is not a new instruction/);
  assert.match(source.content.text, /Title: Improve question alerts/);
  const receipts = f.count('knowledge_command');
  const again = await f.ingestion.importPage('t3code', 'thread');
  assert.equal(again.imported, 0); assert.equal(again.unchanged, 2);
  assert.equal(f.count('knowledge_record'), 2); assert.equal(f.count('knowledge_revision'), 2); assert.equal(f.changes(), 1);
  assert.equal(f.count('knowledge_command'), receipts, 'Unchanged imports must not create more durable command receipts.');
}));

test('bounded imports resume by cursor and edited messages revise the existing source', async () => fixture(async f => {
  for (let i = 0; i < 51; i++) f.add(`m-${i}`, `Original message ${i}`);
  const first = await f.ingestion.importPage('t3code', 'thread');
  assert.equal(first.imported, 50); assert.ok(first.nextCursor);
  const last = await f.ingestion.importPage('t3code', 'thread', first.nextCursor!);
  assert.equal(last.imported, 1); assert.equal(last.nextCursor, null);
  const previous = f.store.knowledge.sourceIdentity('local-thread-history/t3code', 'thread/m-0')!;
  f.t3.prepare('UPDATE projection_thread_messages SET text=? WHERE message_id=?').run('Edited message', 'm-0');
  const revised = await f.ingestion.importPage('t3code', 'thread');
  assert.equal(revised.imported, 1); assert.equal(revised.unchanged, 49);
  const current = f.store.knowledge.sourceIdentity('local-thread-history/t3code', 'thread/m-0')!;
  assert.equal(current.recordId, previous.recordId); assert.notEqual(current.revisionId, previous.revisionId);
  assert.equal(f.count('knowledge_record'), 51); assert.equal(f.count('knowledge_revision'), 52);
  assert.throws(() => f.store.knowledge.sourceIdentity('', 'message'), /identity/);
}));

test('interrupted page retains committed sources and retries without duplicates', async () => fixture(async f => {
  f.add('one', 'First message'); f.add('two', 'Second message');
  let captures = 0;
  const failing: Pick<Persistence, 'knowledge' | 'search'> = { ...f.persistence, knowledge: async (method, ...args) => {
    if (method === 'capture' && ++captures === 2) throw Error('Simulated interruption');
    return Reflect.apply(f.store.knowledge[method], f.store.knowledge, args);
  } };
  await assert.rejects(new LocalThreadIngestion(failing, f.history).importPage('t3code', 'thread'), /interruption/);
  assert.equal(f.count('knowledge_record'), 1); assert.equal(f.count('knowledge_search_record'), 1);
  const retried = await f.ingestion.importPage('t3code', 'thread');
  assert.equal(retried.imported, 1); assert.equal(retried.unchanged, 1); assert.equal(f.count('knowledge_record'), 2);
}));

test('importing both T3 and its Codex session retains one canonical source collection', async () => fixture(async f => {
  f.add('u', 'One shared conversation');
  const codex = new Database(join(f.directory, 'missing.sqlite'));
  try {
    codex.exec(`CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT,created_at INTEGER,updated_at INTEGER,archived INTEGER);
      INSERT INTO threads VALUES('native','Native copy','C:/projects/ada',1792022400,1792022400,0);`);
    f.t3.prepare('INSERT INTO provider_session_runtime VALUES(?,?,?)').run('thread', 'codex', JSON.stringify({ threadId: 'native' }));
    const first = await f.ingestion.importPage('t3code', 'thread');
    const duplicate = await f.ingestion.importPage('codex', 'native');
    assert.equal(first.imported, 1); assert.equal(duplicate.imported, 0); assert.equal(duplicate.unchanged, 1);
    assert.equal(duplicate.thread.provider, 't3code'); assert.equal(f.count('knowledge_record'), 1);
  } finally { codex.close(); }
}));

test('Codex imports remain usable when optional T3 history has an incompatible schema', async () => fixture(async f => {
  const codex = new Database(join(f.directory, 'missing.sqlite'));
  const history = new Database(join(f.directory, 'missing-history.sqlite'));
  try {
    codex.exec(`CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT,created_at INTEGER,updated_at INTEGER,archived INTEGER);
      INSERT INTO threads VALUES('native','Independent Codex history','C:/projects/ada',1792022400,1792022400,0);`);
    history.exec('CREATE TABLE thread_items(thread_id TEXT,turn_id TEXT,item_id TEXT,created_at_ms INTEGER,item_type TEXT,item_json TEXT)');
    history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?)').run('native', 'turn', 'owner-message', 1792022400000,
      'userMessage', JSON.stringify({ type: 'userMessage', content: [{ type: 'text', text: 'Keep Codex imports working independently.' }] }));
    f.t3.exec('DROP TABLE provider_session_runtime');
    assert.equal(f.ingestion.preview('codex', { since: '2026-10-14T00:00:00Z' }).threads.length, 1);
    assert.equal(f.ingestion.page('codex', 'native').records.length, 1);
    const imported = await f.ingestion.importPage('codex', 'native');
    assert.equal(imported.imported, 1); assert.equal(imported.thread.provider, 'codex');
    assert.equal(imported.thread.overlapCheck, 'unavailable');
    const source = f.store.knowledge.sourceIdentity('local-thread-history/codex', 'native/turn/owner-message');
    assert.equal(source?.content.kind, 'source');
    if (source?.content.kind !== 'source') throw Error('Expected retained Codex source.');
    assert.match(source.content.text, /Keep Codex imports working independently/);
    assert.equal(f.count('task'), 0); assert.equal(f.count('input_command'), 0);
    const repeated = await f.ingestion.importPage('codex', 'native');
    assert.equal(repeated.imported, 0); assert.equal(repeated.unchanged, 1);
    assert.equal(repeated.thread.overlapCheck, 'unavailable');
    assert.equal(f.count('knowledge_record'), 1);
  } finally { history.close(); codex.close(); }
}));

test('canonical preview and import cursors stay bound to the returned thread identity', async () => fixture(async f => {
  for (let index = 0; index < 55; index++) f.add(`message-${index}`, `Shared message ${index}`);
  const codex = new Database(join(f.directory, 'missing.sqlite'));
  try {
    codex.exec(`CREATE TABLE threads(id TEXT,title TEXT,cwd TEXT,created_at INTEGER,updated_at INTEGER,archived INTEGER);
      INSERT INTO threads VALUES('native','Native copy','C:/projects/ada',1792022400,1792022400,0);`);
    f.t3.prepare('INSERT INTO provider_session_runtime VALUES(?,?,?)').run('thread', 'codex', JSON.stringify({ threadId: 'native' }));
    const preview = f.ingestion.page('codex', 'native');
    assert.equal(preview.thread.provider, 't3code'); assert.equal(preview.thread.id, 'thread');
    assert.equal(preview.records.length, 50); assert.ok(preview.nextCursor);
    assert.throws(() => f.ingestion.page('codex', 'native', preview.nextCursor!), /returned by the first page/);
    await assert.rejects(f.ingestion.importPage('codex', 'native', preview.nextCursor!), /returned by the first page/);
    const first = await f.ingestion.importPage('codex', 'native');
    const rest = await f.ingestion.importPage(first.thread.provider, first.thread.id, first.nextCursor!);
    assert.equal(first.imported + rest.imported, 55); assert.equal(rest.nextCursor, null);
    assert.equal(f.count('knowledge_record'), 55);
  } finally { codex.close(); }
}));

test('thread routes accept identities and bounded cursors without caller-controlled metadata or paths', async () => fixture(async f => {
  f.add('u', 'A historical message');
  const route = (method: string, path: string, body?: unknown) => threadHistoryRoute(f.ingestion, method, new URL(path, 'http://localhost'), async () => body);
  const preview = await route('GET', '/v1/thread-history/preview?provider=t3code&id=thread');
  assert.equal(preview?.status, 200); assert.equal(f.count('knowledge_record'), 0);
  await assert.rejects(route('GET', '/v1/thread-history?provider=other'), /T3 Code or Codex/);
  await assert.rejects(route('GET', '/v1/thread-history/preview?provider=t3code&id=thread&cursor=-1'), /cursor/);
  await assert.rejects(route('POST', '/v1/thread-history/import', { provider: 't3code', id: 'thread', title: 'Spoofed' }), /Invalid local thread import/);
  await assert.rejects(route('POST', '/v1/thread-history/import', { provider: 't3code', id: 'thread', path: 'C:/private' }), /Invalid local thread import/);
  assert.equal((await route('POST', '/v1/thread-history/import', { provider: 't3code', id: 'thread' }))?.status, 200);
  f.t3.prepare('UPDATE projection_threads SET deleted_at=? WHERE thread_id=?').run('2026-10-15T01:00:00Z', 'thread');
  await assert.rejects(route('GET', '/v1/thread-history/preview?provider=t3code&id=thread'), /unavailable or deleted/);
  assert.equal((await route('DELETE', '/v1/thread-history/import'))?.status, 405);
  assert.equal(await route('GET', '/other'), null);
}));

test('model imports stream saved pages in one call and stop at the initial message boundary', async () => fixture(async f => {
  for (let n = 0; n < 51; n++) f.add(`m-${n}`, `Saved message ${n}`);
  let authorized = 0;
  const result = await importExternalThread(f.persistence, { provider: 't3code', id: 'thread' }, new AbortController().signal,
    async () => { if (++authorized === 1) f.add('late', 'Arrived after import began'); return true; }, undefined, f.history);
  assert.equal(result.imported, 51); assert.equal(result.pages, 2); assert.equal(result.complete, true);
  assert.equal(f.count('knowledge_record'), 51);
  assert.equal(f.store.knowledge.sourceIdentity('local-thread-history/t3code', 'thread/late'), undefined);
  assert.ok(JSON.stringify(result).length < 1500);
  const refreshed = await importExternalThread(f.persistence, { provider: 't3code', id: 'thread' }, new AbortController().signal, async () => true, undefined, f.history);
  assert.equal(refreshed.imported, 1); assert.equal(refreshed.unchanged, 51);
}));

test('model import checks authorization before each capture and resumes saved messages idempotently', async () => fixture(async f => {
  for (let n = 0; n < 3; n++) f.add(`m-${n}`, `Message ${n}`);
  let authorizations = 0;
  await assert.rejects(importExternalThread(f.persistence, { provider: 't3code', id: 'thread' }, new AbortController().signal,
    async () => ++authorizations < 3, undefined, f.history), /stopped before importing/);
  assert.equal(f.count('knowledge_record'), 2); assert.equal(f.count('knowledge_search_record'), 2);
  const resumed = await importExternalThread(f.persistence, { provider: 't3code', id: 'thread' }, new AbortController().signal, async () => true, undefined, f.history);
  assert.equal(resumed.imported, 1); assert.equal(resumed.unchanged, 2);
  const stopped = new AbortController(); stopped.abort(new Error('Owner stopped import'));
  await assert.rejects(importExternalThread(f.persistence, { provider: 't3code', id: 'thread' }, stopped.signal, async () => true, undefined, f.history), /Owner stopped/);
}));

test('model import can request one bounded page and topic routes retain scope and coverage', async () => fixture(async f => {
  for (let n = 0; n < 51; n++) f.add(`m-${n}`, n === 0 ? 'Calendar read permissions' : `Message ${n}`);
  const first = await importExternalThread(f.persistence, { provider: 't3code', id: 'thread', allPages: false }, new AbortController().signal, async () => true, undefined, f.history);
  assert.equal(first.imported, 50); assert.equal(first.complete, false); assert.ok(first.nextCursor);
  const route = await threadHistoryRoute(f.ingestion, 'GET', new URL('http://localhost/v1/thread-history/search?provider=t3code&query=calendar&allHistory=true'), async () => undefined);
  const result = route?.body as { matches: unknown[]; coverage: { searchedMessages: number } };
  assert.equal(result.matches.length, 1); assert.equal(result.coverage.searchedMessages, 51);
  await assert.rejects(threadHistoryRoute(f.ingestion, 'GET', new URL('http://localhost/v1/thread-history?provider=t3code&allHistory=maybe'), async () => undefined), /recent conversations or all history/);
}));

test('an admitted import keeps its real activation fence while importing its own source changes across pages', async () => fixture(async f => {
  for (let n = 0; n < 51; n++) f.add(`m-${n}`, `Saved context ${n}`);
  const { claim, attemptId, activation } = admittedImport(f);
  let watermark: number | undefined, checks = 0;
  const result = await importExternalThread(f.persistence, { provider: 't3code', id: 'thread' }, new AbortController().signal, async () => {
    if (++checks === 2) assert.throws(() => f.store.context.assert(claim.taskId, activation.id), /relevance review/,
      'Ordinary dispatch cannot ignore the import\'s new pending knowledge');
    watermark = f.store.work.authorizeExternalImport(claim, attemptId, watermark); return true;
  }, undefined, f.history, attemptId);
  assert.equal(result.imported, 51); assert.equal(checks, 51); assert.equal(result.pages, 2);
  assert.equal(f.store.work.attempt(attemptId)?.outcome, 'pending');
  assert.throws(() => f.store.context.assert(claim.taskId, activation.id), /relevance review/,
    'The completed import still requires relevance review before unrelated actions');
}));

test('an admitted import stops before its next source when other knowledge changes', async () => fixture(async f => {
  f.add('first', 'First saved message'); f.add('second', 'Second saved message');
  const { claim, attemptId } = admittedImport(f);
  let watermark: number | undefined, checks = 0;
  await assert.rejects(importExternalThread(f.persistence, { provider: 't3code', id: 'thread' }, new AbortController().signal, async () => {
    if (++checks === 2) f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'New owner guidance requires review.' } });
    watermark = f.store.work.authorizeExternalImport(claim, attemptId, watermark); return true;
  }, undefined, f.history, attemptId), /Knowledge changed outside this import/);
  assert.ok(f.store.knowledge.sourceIdentity('local-thread-history/t3code', 'thread/first'));
  assert.equal(f.store.knowledge.sourceIdentity('local-thread-history/t3code', 'thread/second'), undefined);
}));

for (const action of ['stop', 'steer'] as const) test(`an admitted import respects ${action} even when its abort signal has not arrived`, async () => fixture(async f => {
  f.add('first', 'First saved message'); f.add('second', 'Second saved message');
  const { claim, attemptId } = admittedImport(f);
  let watermark: number | undefined, checks = 0;
  await assert.rejects(importExternalThread(f.persistence, { provider: 't3code', id: 'thread' }, new AbortController().signal, async () => {
    if (++checks === 2) {
      const common = { taskId: claim.taskId, revision: f.store.work.task(claim.taskId)!.revision, commandId: randomUUID() };
      f.store.work.apply(action === 'stop' ? { ...common, kind: 'stop' } : { ...common, kind: 'steer', goal: 'Explain the retained result instead.' });
    }
    watermark = f.store.work.authorizeExternalImport(claim, attemptId, watermark); return true;
  }, undefined, f.history, attemptId), /claim is stopped, held, or superseded/i);
  assert.ok(f.store.knowledge.sourceIdentity('local-thread-history/t3code', 'thread/first'));
  assert.equal(f.store.knowledge.sourceIdentity('local-thread-history/t3code', 'thread/second'), undefined);
}));

test('route errors explain unavailable history without leaking database paths or SQL', async () => fixture(async f => {
  await assert.rejects(threadHistoryRoute(f.ingestion, 'GET', new URL('http://localhost/v1/thread-history?provider=codex'), async () => undefined), error => {
    assert.equal((error as { code: string }).code, 'source_unavailable');
    assert.ok(error instanceof Error); assert.match(error.message, /Ada server PC/);
    assert.doesNotMatch(error.message, /SELECT|missing.sqlite|ada-thread-ingestion/); return true;
  });
}));
