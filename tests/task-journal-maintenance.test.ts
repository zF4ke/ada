import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile, stat, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';

test('native Node maintenance CLI verifies a legacy copy before replacement and retains the original until finalization', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada maintenance CLI ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), observer = new Database(path), id = randomUUID();
  try {
    store.accept({ version: 1, conversationId: 'main', commandId: randomUUID(), content: 'Preserve my original source.' });
    store.work.apply({ kind: 'start', taskId: id, commandId: randomUUID(), goal: 'Preserve this task.', model: 'fixture' });
    const claim = store.work.claim()!, privateText = 'Canonical private working context. '.repeat(60000);
    const op = store.work.admit(claim, { id: randomUUID(), effectKey: 'original-cli-op', adapter: 'fixture', resources: [], request: { canonical: 'request' } }, randomUUID()).attempt;
    store.work.observe({ id: randomUUID(), attemptId: op.id, outcome: 'succeeded', released: true, result: { canonical: 'result' } });
    store.work.advance(claim, 'waiting', { version: 1, messages: [{ role: 'assistant', content: privateText }], ownerQuestion: 'Continue?', ownerQuestionMode: 'text', ownerQuestionOptions: [], ownerQuestionId: 'cli-question' }, 'Owner input.');
    for (const row of observer.prepare('SELECT sequence,value FROM task_transition').all() as { sequence: number; value: string }[]) {
      const task = JSON.parse(row.value); task.continuation = { ...task.continuation, messages: [{ role: 'assistant', content: privateText }] };
      observer.prepare('UPDATE task_transition SET value=? WHERE sequence=?').run(JSON.stringify(task), row.sequence);
    }
    observer.exec('UPDATE operation SET rowid=rowid+9000; UPDATE operation_attempt SET rowid=rowid+9000; UPDATE operation_observation SET rowid=rowid+9000');
    const canonical = observer.prepare('SELECT continuation FROM task WHERE task_id=?').get(id), cursor = observer.prepare('SELECT rowid,* FROM operation').all();
    observer.close(); store.close();
    const originalHash = createHash('sha256').update(await readFile(path)).digest('hex');
    const run = (...args: string[]) => spawnSync(process.execPath, ['scripts/compact-task-journal.mjs', '--data-dir', directory, ...args], { cwd: resolve('.'), encoding: 'utf8', windowsHide: true, timeout: 30000 });
    const rejected = run(); assert.notEqual(rejected.status, 0); assert.match(rejected.stderr, /pass --apply/);
    await writeFile(join(directory, 'connection.json'), JSON.stringify({ pid: process.pid }));
    const running = run('--apply'); assert.notEqual(running.status, 0); assert.match(running.stderr, /still running/);
    await rm(join(directory, 'connection.json'));
    const applied = run('--apply'); assert.equal(applied.status, 0, applied.stderr);
    assert.equal(JSON.parse(applied.stdout).phase, 'replaced');
    const previous = join(directory, 'ada.sqlite.before-journal-compaction');
    assert.equal(createHash('sha256').update(await readFile(previous)).digest('hex'), originalHash, 'The original database bytes remain available.');
    assert.ok((await stat(path)).size < (await stat(previous)).size / 2);
    const current = new Database(path);
    try {
      assert.deepEqual(current.prepare('SELECT continuation FROM task WHERE task_id=?').get(id), canonical);
      assert.deepEqual(current.prepare('SELECT rowid,* FROM operation').all(), cursor);
      assert.equal(current.pragma('integrity_check', { simple: true }), 'ok');
      assert.deepEqual(current.pragma('foreign_key_check'), []);
      // Finalization must preserve newly appended work after a successful restart.
      current.prepare("UPDATE task SET goal='Updated after restart.' WHERE task_id=?").run(id);
    } finally { current.close(); }
    const finalized = run('--finalize'); assert.equal(finalized.status, 0, finalized.stderr);
    await assert.rejects(access(previous), { code: 'ENOENT' });
    const verify = new Database(path, { readonly: true });
    try { assert.equal((verify.prepare('SELECT goal FROM task WHERE task_id=?').get(id) as { goal: string }).goal, 'Updated after restart.'); }
    finally { verify.close(); }
    assert.equal(JSON.parse(await readFile(join(directory, 'journal-compaction.json'), 'utf8')).phase, 'complete');
    const repeated = run('--finalize'); assert.notEqual(repeated.status, 0); assert.match(repeated.stderr, /No verified replacement/);
  } finally {
    if (observer.open) observer.close();
    store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
