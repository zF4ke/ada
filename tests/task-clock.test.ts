import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { WorkStore } from '../apps/server/src/work/store.ts';
import { desktopTaskSnapshot, taskActiveTime } from '../apps/server/src/work/presentation.ts';
import { taskClock } from '../apps/server/src/work/task-clock.ts';

test('anchored task and desktop clocks do not reread accumulated working histories', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada clock read ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), db = new Database(path);
  try {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-09T10:00:00Z') });
    const id = randomUUID();
    store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: id, goal: 'Keep timer evidence.', model: 'fixture' });
    t.mock.timers.tick(1000);
    let claim = store.work.claim()!;
    for (let index = 0; index < 20; index++) {
      t.mock.timers.tick(1000);
      store.work.advance(claim, 'ready', { messages: ['Retained private context. '.repeat(2000)], step: index }, null);
      claim = store.work.claim()!;
    }
    t.mock.timers.tick(5000);
    store.work.advance(claim, 'completed', null, null);
    const reference = taskActiveTime(db.prepare("SELECT json_extract(value,'$.status') AS status,json_extract(value,'$.intent') AS intent,committed_at AS at FROM task_transition WHERE task_id=? ORDER BY revision").all(id) as Parameters<typeof taskActiveTime>[0]);
    const prepare = db.prepare.bind(db);
    db.prepare = ((sql: string) => {
      if (sql.includes('FROM task_transition') && sql.includes("json_extract(value,'$.status')") && !sql.includes('LIMIT 1')) {
        throw new Error('Clock read reparsed every retained transition.');
      }
      return prepare(sql);
    }) as typeof db.prepare;
    const work = new WorkStore(db, () => {});
    const current = work.task(id)!;
    assert.deepEqual({ activeMs: current.activeMs, activeSince: current.activeSince }, reference);
    const desktop = desktopTaskSnapshot(db).tasks[0]!;
    assert.deepEqual({ activeMs: desktop.activeMs, activeSince: desktop.activeSince }, reference);
    assert.equal(reference.activeMs, 25000);
  } finally { db.close(); store.close(); t.mock.timers.reset(); await rm(directory, { recursive: true, force: true }); }
});

test('pause, resume, waiting and stopped clocks match their full journal and preserve legacy fallback', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada clock states ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), db = new Database(path);
  try {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-10-09T10:00:00Z') });
    const id = randomUUID();
    store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: id, goal: 'Clock lifecycle.', model: 'fixture' });
    let claim = store.work.claim()!;
    t.mock.timers.tick(3000);
    store.work.apply({ kind: 'pause', commandId: randomUUID(), taskId: id, revision: store.work.task(id)!.revision });
    t.mock.timers.tick(10000);
    store.work.apply({ kind: 'resume', commandId: randomUUID(), taskId: id, revision: store.work.task(id)!.revision });
    claim = store.work.claim()!;
    t.mock.timers.tick(2000);
    store.work.advance(claim, 'waiting', null, 'Waiting on fixture.');
    t.mock.timers.tick(7000);
    store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: id, revision: store.work.task(id)!.revision });
    const history = db.prepare("SELECT revision,json_extract(value,'$.status') AS status,json_extract(value,'$.intent') AS intent,committed_at AS at FROM task_transition WHERE task_id=? ORDER BY revision").all(id) as (Parameters<typeof taskActiveTime>[0][number] & { revision: number })[];
    for (let index = 0; index < history.length; index++) {
      assert.deepEqual(taskClock(db, id, history[index]!.revision), taskActiveTime(history.slice(0, index + 1)));
    }
    const last = history.at(-1)!;
    for (const patch of ["json_remove(value,'$.activeMs','$.activeSince')", "json_set(value,'$.activeMs',-1)", "json_set(value,'$.activeSince','invalid-date')"]) {
      const saved = db.prepare('SELECT value FROM task_transition WHERE task_id=? AND revision=?').get(id, last.revision) as { value: string };
      db.prepare(`UPDATE task_transition SET value=${patch} WHERE task_id=? AND revision=?`).run(id, last.revision);
      assert.deepEqual(taskClock(db, id, last.revision), taskActiveTime(history));
      db.prepare('UPDATE task_transition SET value=? WHERE task_id=? AND revision=?').run(saved.value, id, last.revision);
    }
  } finally { db.close(); store.close(); t.mock.timers.reset(); await rm(directory, { recursive: true, force: true }); }
});
