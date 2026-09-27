import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTaskCount, TaskAttention } from '../apps/desktop/src/task-attention.ts';
import type { Task } from '../packages/protocol/src/work.ts';

const task = (id: string, status: Task['status'], parentId: string | null = null): Task => ({
  id, parentId, sourceCommandId: null, goal: id, model: 'fixture', intent: 'run', status, revision: 1,
  continuation: null, generation: null, waitReason: null, createdAt: '', updatedAt: '', dependencies: [],
});

test('task attention counts open roots and announces only new completions', () => {
  const attention = new TaskAttention();
  const old = task('old', 'completed'), active = task('active', 'running'), child = task('child', 'running', 'active');
  assert.equal(openTaskCount([old, active, child]), 1);
  assert.equal(openTaskCount([old, active, { ...task('paused', 'waiting'), intent: 'pause' }]), 2);
  assert.deepEqual(attention.completed([old, active, child]), []);
  assert.deepEqual(attention.completed([old, active, task('child', 'completed', 'active')]), []);
  assert.deepEqual(attention.completed([old, task('active', 'completed'), task('child', 'completed', 'active')]).map(item => item.id), ['active']);
  assert.deepEqual(attention.completed([old, task('active', 'completed')]), []);
  assert.equal(openTaskCount([old, task('active', 'completed')]), 0);
});
