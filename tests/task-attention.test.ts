import { parseOwnerAnswer, parseOwnerQuestion } from '../packages/protocol/src/questions.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openTaskCount, TaskAttention } from '../apps/desktop/src/task-attention.ts';
import type { Task } from '../packages/protocol/src/work.ts';

const task = (id: string, status: Task['status'], parentId: string | null = null): Task => ({
  id, parentId, sourceCommandId: null, goal: id, model: 'fixture', intent: 'run', status, revision: 1,
  continuation: null, generation: null, waitReason: null, createdAt: '', updatedAt: '', dependencies: [],
});

test('task attention counts open roots and announces newly finished or blocked tasks', () => {
  const attention = new TaskAttention();
  const old = task('old', 'completed'), active = task('active', 'running'), child = task('child', 'running', 'active');
  assert.equal(openTaskCount([old, active, child]), 1);
  assert.equal(openTaskCount([old, active, { ...task('paused', 'waiting'), intent: 'pause' }]), 1);
  assert.deepEqual(attention.finished([old, active, child]), []);
  assert.deepEqual(attention.finished([old, active, task('child', 'completed', 'active')]), []);
  assert.deepEqual(attention.finished([old, task('active', 'failed'), task('child', 'completed', 'active')]).map(item => item.id), ['active']);
  assert.deepEqual(attention.finished([old, task('active', 'failed')]), []);
  assert.deepEqual(attention.finished([old, task('active', 'completed')]).map(item => item.id), ['active']);
  assert.equal(openTaskCount([old, task('active', 'completed')]), 0);
});

test('owner questions notify once when a task starts waiting', () => {
  const attention = new TaskAttention();
  attention.finished([task('active', 'running')]);
  const waiting = { ...task('active', 'waiting'), continuation: { ownerQuestion: 'Which tint?' } };
  assert.deepEqual(attention.finished([waiting]), [waiting]);
  assert.deepEqual(attention.finished([waiting]), []);
});

test('question modes allow custom answers and reject ambiguous or invalid choices', () => {
  const text = parseOwnerQuestion({ question: 'What should change?' });
  assert.equal(text.mode, 'text');
  assert.deepEqual(parseOwnerAnswer({ selections: [], text: ' More contrast ' }, text), { selections: [], text: 'More contrast' });
  const single = parseOwnerQuestion({ question: 'Theme?', mode: 'single', options: [{ label: 'Dark' }, { label: 'Light' }] });
  assert.throws(() => parseOwnerAnswer({ selections: ['Dark', 'Light'], text: '' }, single));
  assert.throws(() => parseOwnerAnswer({ selections: ['Unknown'], text: '' }, single));
  assert.throws(() => parseOwnerAnswer({ selections: [], text: ' ' }, single));
  assert.equal(parseOwnerAnswer({ selections: [], text: 'Follow Windows' }, single).text, 'Follow Windows');
  const multiple = { ...single, mode: 'multiple' as const };
  assert.equal(parseOwnerAnswer({ selections: ['Dark', 'Light'], text: '' }, multiple).selections.length, 2);
  assert.throws(() => parseOwnerAnswer({ selections: ['Dark', 'Dark'], text: '' }, multiple));
  assert.throws(() => parseOwnerQuestion({ question: 'Theme?', mode: 'single', options: [{ label: 'Dark' }, { label: ' dark ' }] }));
  assert.throws(() => parseOwnerQuestion({ question: 'Theme?', mode: 'single', options: [] }));
});

test('paused roots are excluded while run-intent open roots remain counted', () => {
  const active2 = task('active2', 'running');
  assert.equal(openTaskCount([task('r-ready', 'ready'), task('r-running', 'running'), task('r-recovering', 'recovering'), task('r-waiting', 'waiting')]), 4);
  assert.equal(openTaskCount([active2, { ...task('p-waiting', 'waiting'), intent: 'pause' }]), 1);
  assert.equal(openTaskCount([active2, { ...task('p-running', 'running'), intent: 'pause' }]), 1);
  assert.equal(openTaskCount([{ ...task('only-paused', 'waiting'), intent: 'pause' }]), 0);
});
