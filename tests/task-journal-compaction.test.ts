import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { compactTaskTransitionBatch, compactDatabaseCopy } from '../apps/server/src/work/journal-compaction.ts';
import { taskClock } from '../apps/server/src/work/task-clock.ts';

test('a damaged legacy transition rolls back the bounded compaction batch', () => {
  const db = new Database(':memory:');
  try {
    db.exec('CREATE TABLE task_transition(sequence INTEGER PRIMARY KEY,task_id TEXT,revision INTEGER,kind TEXT,value TEXT)');
    const task = { id: 'fixture-task', revision: 1, continuation: { messages: [{ role: 'assistant', content: 'Preserve this if the batch fails.' }] } };
    db.prepare('INSERT INTO task_transition VALUES(1,?,1,?,?)').run(task.id, 'task.advanced', JSON.stringify(task));
    db.prepare('INSERT INTO task_transition VALUES(2,?,2,?,?)').run(task.id, 'task.advanced', JSON.stringify({ ...task, id: 'wrong-task', revision: 2 }));
    const original = db.prepare('SELECT * FROM task_transition ORDER BY sequence').all();
    assert.throws(() => compactTaskTransitionBatch(db), /identity mismatch/);
    assert.deepEqual(db.prepare('SELECT * FROM task_transition ORDER BY sequence').all(), original);
  } finally { db.close(); }
});

test('transition journal stores bounded public state while canonical continuation remains resumable', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'Ada journal size ')), path = join(dir, 'ada.sqlite');
  const store = new ConversationStore(path), db = new Database(path);
  try {
    const id = randomUUID();
    store.work.apply({ commandId: randomUUID(), taskId: id, kind: 'start', goal: 'Keep original work.', model: 'fixture' });
    const claim = store.work.claim()!, content = 'private retained work '.repeat(60000);
    store.work.advance(claim, 'waiting', { version: 1, stage: 'model', step: randomUUID(), messages: [{ role: 'user', content }], ownerQuestion: 'Continue?', ownerQuestionId: 'question-id', ownerQuestionMode: 'text', ownerQuestionOptions: [], browserOwner: 'browser-id' }, 'Owner answer needed.');
    const sizes = db.prepare('SELECT length(value) AS bytes FROM task_transition WHERE task_id=?').all(id) as { bytes: number }[];
    assert.ok(sizes.every(row => row.bytes < 4000), 'Every transition excludes accumulated working messages.');
    assert.ok(JSON.stringify(store.work.task(id)!.continuation).includes(content));
    const events = store.work.events(0), latest = events.at(-1)!.task;
    assert.equal((latest.continuation as { ownerQuestion: string }).ownerQuestion, 'Continue?');
    assert.ok(!JSON.stringify(events).includes(content));
    store.work.recover();
    assert.ok(JSON.stringify(store.work.task(id)!.continuation).includes(content), 'Recovery retains the canonical working context.');
  } finally { db.close(); store.close(); await rm(dir, { recursive: true, force: true }); }
});

test('legacy event compaction is resumable and preserves event replay, clocks, owner input and exact canonical evidence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'Ada journal compact ')), path = join(dir, 'ada.sqlite');
  let store = new ConversationStore(path); const db = new Database(path);
  try {
    store.accept({ version: 1, commandId: randomUUID(), conversationId: 'main', content: 'Retain this original owner source.' });
    const id = randomUUID(); store.work.apply({ commandId: randomUUID(), taskId: id, kind: 'start', goal: 'Preserve this fixture.', model: 'fixture' });
    const claim = store.work.claim()!, privateText = 'retained source and tool history '.repeat(50000);
    const op = store.work.admit(claim, { id: randomUUID(), effectKey: 'original-operation', adapter: 'fixture', request: { exact: 'canonical request' }, resources: [] }, randomUUID()).attempt;
    store.work.observe({ id: randomUUID(), attemptId: op.id, outcome: 'succeeded', released: true, result: { exact: 'canonical observation' } });
    store.work.advance(claim, 'waiting', { version: 1, messages: [{ role: 'assistant', content: privateText }], ownerQuestion: 'Pick one?', ownerQuestionId: 'fixture-question', ownerQuestionMode: 'text', ownerQuestionOptions: [] }, 'Question.');
    const waiting = store.work.task(id)!;
    store.work.apply({ commandId: randomUUID(), taskId: id, kind: 'answer', revision: waiting.revision, questionId: 'fixture-question', answer: { selections: [], text: 'Preserve the owner answer.' } });
    // Recreate the pre-fix journal format without changing canonical tasks or operations.
    const journal = db.prepare('SELECT sequence,kind,value FROM task_transition ORDER BY sequence').all() as { sequence: number; kind: string; value: string }[];
    for (const row of journal) {
      const value = JSON.parse(row.value), answer = value.continuation?.journalOwnerAnswer;
      value.continuation = { ...value.continuation, messages: [{ role: 'assistant', content: privateText }, ...(answer ? [{ role: 'user', content: JSON.stringify(answer) }] : [])] };
      delete value.continuation.journalOwnerAnswer;
      db.prepare('UPDATE task_transition SET value=? WHERE sequence=?').run(JSON.stringify(value), row.sequence);
    }
    const rowidTables = (db.prepare("SELECT name FROM pragma_table_list WHERE schema='main' AND type='table' AND wr=0 AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).filter(({ name }) => {
      const columns = db.prepare(`PRAGMA table_info("${name}")`).all() as { pk: number; type: string }[];
      const primary = columns.filter(column => column.pk);
      return !(primary.length === 1 && primary[0]!.type === 'INTEGER');
    });
    // Durable history cursors have gaps after deletion. Sparse IDs must not be renumbered.
    for (const { name } of rowidTables) db.exec(`UPDATE "${name}" SET rowid=rowid+1000`);
    const rowidContents = () => Object.fromEntries(rowidTables.map(({ name }) => [name, db.prepare(`SELECT rowid,* FROM "${name}" ORDER BY rowid`).all()]));
    const originalRowids = rowidContents();
    assert.ok((db.prepare('SELECT rowid AS cursor FROM operation').get() as { cursor: number }).cursor > 1000);
    const originalHistory = store.work.history(id);
    const canonical = () => Object.fromEntries(['task', 'operation', 'operation_attempt', 'operation_observation', 'task_command', 'client_event', 'pending_delivery'].map(table => [table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all()]));
    const original = canonical(), replay = store.events(0), clocks = journal.map(row => { const task = JSON.parse(row.value); return taskClock(db, id, task.revision); });
    const pageCounts = () => Number(db.pragma('page_count', { simple: true }));
    const originalPages = pageCounts();
    let after = 0, changed = 0, bytesBefore = 0, bytesAfter = 0;
    while (true) {
      const batch = compactTaskTransitionBatch(db, after, 2);
      after = batch.after; changed += batch.changed; bytesBefore += batch.bytesBefore; bytesAfter += batch.bytesAfter;
      if (batch.done) break;
    }
    assert.equal(changed, journal.length); assert.ok(bytesAfter < bytesBefore / 20);
    assert.deepEqual(canonical(), original, 'Only event projection values changed.');
    assert.deepEqual(store.events(0), replay);
    assert.deepEqual(journal.map(row => taskClock(db, id, JSON.parse(row.value).revision)), clocks);
    const answered = db.prepare("SELECT value FROM task_transition WHERE kind='task.answered'").get() as { value: string };
    assert.equal(JSON.parse(answered.value).continuation.journalOwnerAnswer.answer.text, 'Preserve the owner answer.');
    assert.ok(!answered.value.includes(privateText));
    assert.equal(compactTaskTransitionBatch(db, 0, 32).changed, 0, 'A repeated maintenance run skips already compact rows.');
    db.pragma('wal_checkpoint(TRUNCATE)');
    const copy = join(dir, 'compact.sqlite'); compactDatabaseCopy(db, copy);
    assert.ok((await stat(copy)).size < originalPages * Number(db.pragma('page_size', { simple: true })) / 2, 'Compact export omits freed pages.');
    const backup = new Database(copy, { readonly: true });
    try {
      assert.equal(backup.pragma('integrity_check', { simple: true }), 'ok'); assert.deepEqual(backup.pragma('foreign_key_check'), []);
      for (const [table, rows] of Object.entries(original)) assert.deepEqual(backup.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(), rows);
      for (const { name } of rowidTables) {
        if (name === 'task_transition') continue;
        assert.deepEqual(backup.prepare(`SELECT rowid,* FROM "${name}" ORDER BY rowid`).all(), originalRowids[name], `Sparse rowid mappings and exact ${name} contents survive export.`);
      }
      assert.equal((backup.prepare("SELECT json_extract(value,'$.continuation.journalOwnerAnswer.answer.text') AS text FROM task_transition WHERE kind='task.answered'").get() as { text: string }).text, 'Preserve the owner answer.');
    } finally { backup.close(); }
    assert.throws(() => compactDatabaseCopy(db, copy), /exists|not empty|output file/i);
    db.close(); store.close(); store = new ConversationStore(copy);
    assert.deepEqual(store.work.history(id), originalHistory, 'A saved operation-history cursor still names the same evidence after export.');
    assert.ok(JSON.stringify(store.work.task(id)!.continuation).includes(privateText)); store.work.recover();
    assert.ok(JSON.stringify(store.work.task(id)!.continuation).includes('Preserve the owner answer.'));
  } finally { if (db.open) db.close(); store.close(); await rm(dir, { recursive: true, force: true }); }
});
