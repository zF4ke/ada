import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { KnowledgeStore } from '../apps/server/src/knowledge/store.ts';
import { KnowledgeSearch } from '../apps/server/src/knowledge/search.ts';
import * as vector from 'sqlite-vec';

test('repeated capture, indexing and exact reads reuse SQL statements without mixing record identities', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada knowledge statements ')), path = join(directory, 'ada.sqlite');
  const schema = new ConversationStore(path); schema.close();
  const db = new Database(path); vector.load(db);
  const prepare = db.prepare.bind(db);
  let preparations = 0, evidenceQuery = '';
  db.prepare = ((sql: string) => {
    preparations++;
    if (sql.includes('WITH RECURSIVE evidence')) evidenceQuery = sql;
    return prepare(sql);
  }) as typeof db.prepare;
  const knowledge = new KnowledgeStore(db), search = new KnowledgeSearch(db, knowledge);
  try {
    const records = db.transaction(() => Array.from({ length: 1000 }, (_, index) => knowledge.capture({ id: randomUUID(), causeId: randomUUID(),
      source: { kind: 'source', origin: 'owner', text: `Distinct source ${index}.` } })))();
    search.synchronize();
    const beforeDispatch = preparations;
    for (let index = 0; index < 1000; index++) search.references('fixture-task', [records[index]!.recordId]);
    assert.ok(preparations - beforeDispatch < 10, 'Reference checks must not prepare the same query again for every dispatch.');
    for (const index of [0, 499, 999]) {
      const record = knowledge.inspect(records[index]!.recordId)!;
      assert.equal(record.revisionId, records[index]!.revisionId);
      assert.equal(record.content.kind === 'source' && record.content.text, `Distinct source ${index}.`);
      assert.equal(search.query({ text: 'Distinct', directIds: [record.recordId] }).guidance[0]!.record.revisionId, record.revisionId);
    }
    assert.deepEqual(knowledge.lineageReferences(records[499]!.recordId),
      [{ recordId: records[499]!.recordId, revisionId: records[499]!.revisionId }]);
    const plan = prepare(`EXPLAIN QUERY PLAN ${evidenceQuery}`).all(records[499]!.revisionId) as { detail: string }[];
    assert.ok(!plan.some(row => /^SCAN [kr]$/.test(row.detail)),
      'Reading one original must not scan the source or revision corpus.');
    assert.ok(preparations < 150, `Repeated operations prepared ${preparations} statements instead of reusing their fixed queries.`);
  } finally {
    db.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    assert.ok(basename(directory).startsWith('Ada knowledge statements '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
