import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { readTaskGuidance } from '../apps/server/src/work/task-guidance-store.ts';

test('canonical skill observations survive erased working history, exclude other tasks and unsuccessful or shell reads', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`CREATE TABLE operation(operation_id TEXT,task_id TEXT,adapter TEXT,request TEXT);
      CREATE TABLE operation_attempt(operation_id TEXT,attempt_number INTEGER,outcome TEXT,result TEXT);
      CREATE TABLE erased_task(task_id TEXT);`);
    const text = 'Validate the result, then stop.';
    const result = { id: 'a'.repeat(64), name: 'checks', path: 'SKILL.md', text, hash: createHash('sha256').update(text).digest('hex'), offset: 0, nextOffset: Buffer.byteLength(text), bytes: Buffer.byteLength(text), complete: true };
    const add = (id: string, task: string, adapter: string, outcome: string) => {
      db.prepare('INSERT INTO operation VALUES(?,?,?,?)').run(id, task, adapter, JSON.stringify({ id: result.id, project: null }));
      db.prepare('INSERT INTO operation_attempt VALUES(?,1,?,?)').run(id, outcome, JSON.stringify(result));
    };
    add('read', 'task', 'read_skill', 'succeeded');
    add('repeat', 'task', 'read_skill', 'succeeded');
    add('failed', 'task', 'read_skill', 'failed');
    add('shell', 'task', 'run_shell', 'succeeded');
    add('other-task', 'other', 'read_skill', 'succeeded');
    const guidance = readTaskGuidance(db, 'task');
    assert.equal(guidance.files.length, 1);
    assert.equal(guidance.files[0]!.ranges.length, 1);
    assert.equal(guidance.files[0]!.ranges[0]!.text, text);
    db.prepare('INSERT INTO erased_task VALUES(?)').run('task');
    assert.deepEqual(readTaskGuidance(db, 'task'), { files: [] });
  } finally { db.close(); }
});
