import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { KnowledgeStore } from '../apps/server/src/knowledge/store.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { TextProjectionPump } from '../apps/server/src/knowledge/text-projection.ts';

async function fixture(count = 300) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada text projection ')), path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path);
  const db = new Database(path);
  const knowledge = new KnowledgeStore(db);
  const records = db.transaction(() => Array.from({ length: count }, (_, index) => knowledge.capture({ id: randomUUID(), causeId: randomUUID(),
    source: { kind: 'source', origin: 'owner', text: `Projection original ${index}.`, external: { namespace: 'projection', id: String(index) } } })))();
  return { path, db, get store() { return store; }, records,
    restart() { store.close(); store = new ConversationStore(path); },
    async close() { db.close(); store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
      assert.ok(basename(directory).startsWith('Ada text projection ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}

test('text catch-up commits bounded pages and resumes a tuple cursor after restart', async () => {
  const f = await fixture();
  try {
    // A snapshot merge can retain many records in one memory change.
    f.db.prepare('UPDATE knowledge_change_record SET change_sequence=1').run();
    const first = f.store.search.synchronizePage({ records: 17, bytes: 4096 });
    assert.equal(first.processed, 17); assert.equal(first.complete, false);
    assert.equal(first.coverage, 0, 'An unfinished sweep must not advance complete coverage.');
    assert.equal((f.db.prepare('SELECT count(*) AS n FROM knowledge_search_record').get() as { n: number }).n, 17);
    f.restart();
    let page = f.store.search.synchronizePage({ records: 17, bytes: 4096 }), pages = 2;
    while (!page.complete) { assert.ok(page.processed <= 17); page = f.store.search.synchronizePage({ records: 17, bytes: 4096 }); pages++; }
    assert.ok(pages > 10);
    assert.equal((f.db.prepare('SELECT count(*) AS n FROM knowledge_search_record').get() as { n: number }).n, 300);
    assert.equal(page.coverage, 300);
    assert.equal(f.store.search.query({ text: 'original' }).coverage.lexicalSequence, 300);
    f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'One later source.' } });
    assert.equal(f.store.search.synchronizePage().processed, 1, 'The completed sequence must not be visited again.');
  } finally { await f.close(); }
});

test('page rollback retains its cursor and concurrent revisions require a second sweep', async () => {
  const f = await fixture(40);
  try {
    f.store.search.synchronizePage({ records: 5, bytes: 4096 });
    const before = f.db.prepare('SELECT * FROM knowledge_text_sweep').get();
    f.db.exec("CREATE TRIGGER fail_projection BEFORE INSERT ON knowledge_search_record BEGIN SELECT raise(ABORT,'fixture projection failure'); END;");
    assert.throws(() => f.store.search.synchronizePage({ records: 5, bytes: 4096 }), /fixture projection failure/);
    assert.deepEqual(f.db.prepare('SELECT * FROM knowledge_text_sweep').get(), before);
    f.db.exec('DROP TRIGGER fail_projection');
    const original = f.records[0]!;
    f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), baseRevisionId: original.revisionId,
      source: { kind: 'source', origin: 'owner', text: 'A newly revised projection source.', external: { namespace: 'projection', id: '0' } } });
    // The original sweep's frozen horizon cannot acknowledge the later source.
    let page = f.store.search.synchronizePage({ records: 5, bytes: 4096 });
    while (page.coverage === 0) page = f.store.search.synchronizePage({ records: 5, bytes: 4096 });
    assert.equal(page.coverage, 40); assert.equal(page.complete, false);
    assert.equal(f.store.search.synchronize(), 41);
    assert.ok(f.store.search.query({ text: 'newly' }).candidates.some(item => item.record.content.kind === 'source' && item.record.content.text.includes('newly')));
  } finally { await f.close(); }
});

test('the persistence worker answers control requests while retrieval catches up', async () => {
  const f = await fixture(1500);
  let persistence: Persistence | undefined;
  try {
    persistence = new Persistence(f.path); await persistence.ready;
    const taskId = randomUUID();
    const task = await persistence.work('apply', { commandId: randomUUID(), kind: 'start', taskId, goal: 'Projection responsiveness.', model: 'fixture' });
    let queried = false;
    const query = persistence.search('query', { text: 'original' }).then(value => { queried = true; return value; });
    await persistence.eventSequence();
    assert.equal(queried, false, 'Status must run before the backlog finishes.');
    const last = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(),
      source: { kind: 'source', origin: 'owner', text: 'An interleaved canonical source.' } });
    await persistence.work('apply', { commandId: randomUUID(), kind: 'stop', taskId, revision: task[0]!.revision });
    assert.equal(queried, false, 'Stop must run before the backlog finishes.');
    assert.equal((await persistence.work('task', taskId))!.intent, 'stop');
    const result = await query;
    assert.ok(result.coverage.lexicalSequence >= last.changeSequence);
    const followup = await persistence.search('query', { text: 'interleaved' });
    assert.ok(followup.candidates.some(item => item.record.recordId === last.recordId));
  } finally { await persistence?.close(); await f.close(); }
});

test('source erasure removes searchable copies during an interrupted sweep and restart cannot restore them', async () => {
  const f = await fixture(50);
  try {
    f.store.search.synchronizePage({ records: 5 });
    const indexed = f.db.prepare('SELECT record_id AS id FROM knowledge_search_record LIMIT 1').get() as { id: string };
    const plan = f.store.deletionPlan([indexed.id]);
    f.store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    assert.equal(f.db.prepare('SELECT 1 FROM knowledge_search_record WHERE record_id=?').get(indexed.id), undefined);
    assert.equal(f.db.prepare('SELECT 1 FROM knowledge_fts WHERE record_id=?').get(indexed.id), undefined);
    f.restart(); f.store.search.synchronize();
    assert.equal(f.db.prepare('SELECT 1 FROM knowledge_fts WHERE record_id=?').get(indexed.id), undefined);
    assert.equal(f.store.search.query({ text: 'original', directIds: [indexed.id] }).coverage.missingDirectIds[0], indexed.id);
  } finally { await f.close(); }
});

test('snapshot replay during catch-up preserves atomic canonical merge and complete lexical coverage', async () => {
  const sender = await fixture(75), receiver = await fixture(0);
  try {
    const snapshot = join(dirname(sender.path), 'snapshot.sqlite'); sender.store.transfer.writeSnapshot(snapshot);
    assert.equal(receiver.store.transfer.mergeSnapshot(snapshot, join(dirname(receiver.path), 'assets')).added, 75);
    assert.equal((receiver.db.prepare('SELECT count(DISTINCT change_sequence) AS n FROM knowledge_change_record').get() as { n: number }).n, 1);
    receiver.store.search.synchronizePage({ records: 7 });
    assert.equal(receiver.store.transfer.mergeSnapshot(snapshot, join(dirname(receiver.path), 'assets')).added, 0);
    assert.equal(receiver.store.transfer.summary().records, 75, 'Partial projection does not publish partial canonical evidence.');
    receiver.restart(); receiver.store.search.synchronize();
    assert.equal((receiver.db.prepare('SELECT count(*) AS n FROM knowledge_search_record').get() as { n: number }).n, 75);
    assert.equal(receiver.store.search.query({ text: 'original' }).coverage.eligible, 75);
  } finally { await receiver.close(); await sender.close(); }
});

test('a large body uses a page of its own and retains its full searchable tail', async () => {
  const f = await fixture(0);
  try {
    for (let index = 0; index < 2; index++) f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(),
      source: { kind: 'source', origin: 'owner', text: 'ordinary '.repeat(40_000) + `distincttail${index}` } });
    const page = f.store.search.synchronizePage({ records: 100, bytes: 32_000 });
    assert.equal(page.processed, 1); assert.equal(page.complete, false); assert.ok(page.bytes > 32_000);
    const result = f.store.search.query({ text: 'distincttail1' });
    assert.ok(result.candidates.some(item => item.record.content.kind === 'source' && item.record.content.text.endsWith('distincttail1')));
  } finally { await f.close(); }
});

test('shared pump failure rejects all waiters and permits a later retry', async () => {
  let remaining = 3, pages = 0, failing = true;
  const pump = new TextProjectionPump({ pending: () => remaining > 0, page: () => {
    pages++; if (failing) throw new Error('fixture projection page failed'); remaining--;
  } });
  const failed = await Promise.allSettled([pump.ready(), pump.ready(), pump.ready()]);
  assert.ok(failed.every(result => result.status === 'rejected' && /fixture projection/.test(String(result.reason))));
  assert.equal(pages, 1, 'Concurrent waiters share the failed page.');
  failing = false; await Promise.all([pump.ready(), pump.ready()]);
  assert.equal(pages, 4); assert.equal(remaining, 0);
});

test('Stop during importer preflight prevents a parsed page from committing', async () => {
  const f = await fixture(1500);
  let persistence: Persistence | undefined;
  try {
    persistence = new Persistence(f.path); await persistence.ready;
    const taskId = randomUUID();
    await persistence.work('apply', { commandId: randomUUID(), kind: 'start', taskId, goal: 'Import fixture.', model: 'fixture' });
    const claim = (await persistence.work('claim', []))!, attemptId = randomUUID();
    const request = { path: 'notes.txt', namespace: 'projection/import', format: 'text' as const };
    await persistence.work('admit', claim, { id: randomUUID(), effectKey: attemptId, adapter: 'import_sources', request, resources: [] }, attemptId);
    const input = join(dirname(f.path), 'notes.txt'); await writeFile(input, 'An already parsed import.');
    const snapshot = await new KnowledgeAssets(dirname(f.path), persistence).stageFile(input, new AbortController().signal);
    const progress = await persistence.importing('begin', claim, attemptId, snapshot);
    let settled = false;
    const page = persistence.importing('page', claim, attemptId, { offset: 0, ordinal: 0 }, [{ start: 0, end: snapshot.bytes,
      source: { kind: 'source', origin: 'import', text: 'An already parsed import.', external: { namespace: request.namespace, id: '1' } } }], snapshot.bytes, true);
    const rejected = assert.rejects(page, /conflict/).then(() => { settled = true; });
    await persistence.eventSequence();
    await persistence.work('apply', { commandId: randomUUID(), kind: 'stop', taskId, revision: claim.revision });
    assert.equal(settled, false, 'Control was applied during catch-up.');
    await rejected;
    assert.equal((await persistence.importing('get', progress.id))!.ordinal, 0);
    assert.equal((f.db.prepare("SELECT count(*) AS n FROM source_identity WHERE namespace='projection/import'").get() as { n: number }).n, 0);
  } finally { await persistence?.close(); await f.close(); }
});
