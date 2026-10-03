import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';

test('scheduler reads lifecycle and valid waiting flags without hydrating retained task histories', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada scheduler '));
  const path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path);
  const db = new Database(path);
  try {
    const ids: string[] = [];
    const create = (status: string, intent: string, continuation: unknown, parentId: string | null = null) => {
      const taskId = randomUUID();
      store.work.apply({ kind: 'start', commandId: randomUUID(), taskId, goal: 'Scheduler fixture', model: 'fixture' });
      db.prepare('UPDATE task SET status=?,intent=?,continuation=?,parent_task_id=? WHERE task_id=?')
        .run(status, intent, JSON.stringify(continuation), parentId, taskId);
      ids.push(taskId);
      return taskId;
    };
    const state = { version: 1, stage: 'model', step: 'step', messages: [{ role: 'user', content: 'x'.repeat(100_000) }] };
    const parent = create('waiting', 'run', { ...state, children: true });
    const child = create('completed', 'run', { ...state, children: true }, parent);
    const resources = create('waiting', 'pause', { ...state, stage: 'tools', resources: true });
    const joining = create('waiting', 'run', { ...state, joinChildren: true });
    const invalid = create('waiting', 'run', { resources: true, children: true, joinChildren: true });
    const active = create('running', 'run', { ...state, resources: true });
    const expected = store.work.snapshot().tasks;
    store.work.task = () => { throw new Error('Scheduler must not hydrate a task or its transition history'); };
    const rows = store.work.schedulingTasks();
    assert.equal(rows.length, ids.length);
    for (const row of rows) {
      const original = expected.find(task => task.id === row.id)!;
      for (const key of ['id', 'parentId', 'intent', 'status', 'revision'] as const) assert.equal(row[key], original[key]);
      assert.ok(!('continuation' in row), 'Working history must not cross the scheduling boundary');
    }
    const flags = (id: string) => {
      const { resources, children, joinChildren } = rows.find(row => row.id === id)!;
      return { resources, children, joinChildren };
    };
    assert.deepEqual(flags(parent), { resources: false, children: true, joinChildren: false });
    assert.deepEqual(flags(resources), { resources: true, children: false, joinChildren: false });
    assert.deepEqual(flags(joining), { resources: false, children: false, joinChildren: true });
    for (const id of [child, invalid, active]) assert.deepEqual(flags(id), { resources: false, children: false, joinChildren: false });
  } finally {
    db.close(); store.close(); await rm(directory, { recursive: true, force: true });
  }
});
