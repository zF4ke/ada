import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { ConversationStore } from '../apps/server/src/store.ts';

async function fixture(adapter = 'exec_command') {
  const directory = await mkdtemp(join(tmpdir(), 'Ada shell effects '));
  const store = new ConversationStore(join(directory, 'ada.sqlite')), work = store.work;
  const task = work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Run a managed command.', model: 'fixture' })[0]!;
  const claim = work.claim()!;
  const launch = work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter,
    request: { script: 'fixture' }, resources: [{ key: 'local', mode: 'write' }] }, randomUUID()).attempt;
  work.markSent(claim, launch.id);
  work.observe({ id: randomUUID(), attemptId: launch.id, outcome: 'succeeded', released: false,
    result: { session: { id: launch.id, state: 'running' } } });
  return { work, task, claim, launch, async close() {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada shell effects '));
    await rm(directory, { recursive: true, force: true });
  } };
}

for (const adapter of ['exec_command', 'run_shell']) test(`a yielded ${adapter} permits model continuation while retaining exclusive resources and forbidding completion`, async () => {
  const f = await fixture(adapter);
  try {
    assert.throws(() => f.work.advance(f.claim, 'completed', null, null), /Resolve all operations/);
    f.work.advance(f.claim, 'ready', { version: 1, stage: 'model', messages: [] }, null);
    const claim = f.work.claim()!;
    assert.equal(claim.taskId, f.task.id);
    assert.throws(() => f.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'run_shell',
      request: {}, resources: [{ key: 'local', mode: 'write' }] }, randomUUID()), /resource/);
    const poll = f.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'write_stdin', request: {}, resources: [] }, randomUUID()).attempt;
    f.work.observe({ id: randomUUID(), attemptId: poll.id, outcome: 'succeeded', released: true, result: {} });
    f.work.observe({ id: randomUUID(), attemptId: f.launch.id, outcome: 'failed', released: true,
      result: { session: { id: f.launch.id, state: 'exited' }, exitCode: 1 } });
    f.work.advance(claim, 'completed', null, null);
    assert.equal(f.work.task(f.task.id)?.status, 'completed');
  } finally { await f.close(); }
});

test('stopping a yielded shell waits for the original job to release its resources', async () => {
  const f = await fixture();
  try {
    f.work.advance(f.claim, 'ready', null, null);
    f.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: f.task.id, revision: f.work.task(f.task.id)!.revision });
    assert.equal(f.work.task(f.task.id)?.status, 'recovering');
    f.work.observe({ id: randomUUID(), attemptId: f.launch.id, outcome: 'cancelled', released: true,
      result: { session: { id: f.launch.id, state: 'cancelled' } } });
    assert.equal(f.work.task(f.task.id)?.status, 'stopped');
  } finally { await f.close(); }
});

test('restart makes a live shell uncertain instead of relaunching or accepting its admission as completion', async () => {
  const f = await fixture();
  try {
    f.work.advance(f.claim, 'ready', null, null);
    f.work.recover();
    assert.equal(f.work.attempt(f.launch.id)?.outcome, 'uncertain');
    assert.equal(f.work.task(f.task.id)?.status, 'recovering');
    assert.equal(f.work.claim(), undefined);
    f.work.observe({ id: randomUUID(), attemptId: f.launch.id, outcome: 'failed', released: true, result: { interrupted: true } });
    assert.equal(f.work.task(f.task.id)?.status, 'ready');
  } finally { await f.close(); }
});

test('an owner answer can continue a task with a retained shell, but cannot bypass an uncertain job', async () => {
  const f = await fixture();
  try {
    const questionId = randomUUID();
    f.work.advance(f.claim, 'waiting', { version: 1, stage: 'model', messages: [], ownerQuestion: 'Which input should the command receive?', ownerQuestionId: questionId }, 'Waiting for input.');
    const current = f.work.task(f.task.id)!;
    f.work.apply({ kind: 'answer', commandId: randomUUID(), taskId: current.id, revision: current.revision,
      questionId, answer: { selections: [], text: 'Use the chosen input.' } });
    assert.equal(f.work.task(f.task.id)?.status, 'ready');
    assert.equal(f.work.attempt(f.launch.id)?.released, false);
    const claim = f.work.claim()!;
    f.work.advance(claim, 'waiting', { version: 1, stage: 'model', messages: [], ownerQuestion: 'Confirm?', ownerQuestionId: questionId }, 'Waiting for input.');
    f.work.recover();
    assert.throws(() => f.work.apply({ kind: 'answer', commandId: randomUUID(), taskId: current.id,
      revision: f.work.task(current.id)!.revision, questionId, answer: { selections: [], text: 'Yes' } }), /no longer waiting/);
  } finally { await f.close(); }
});

test('an incomplete or mismatched shell receipt never bypasses operation ownership', async () => {
  const f = await fixture();
  try {
    for (const result of [null, {}, { session: { id: randomUUID(), state: 'running' } }]) {
      f.work.observe({ id: randomUUID(), attemptId: f.launch.id, outcome: 'succeeded', released: false, result });
      assert.throws(() => f.work.advance(f.claim, 'ready', null, null), /Resolve all operations/);
    }
  } finally { await f.close(); }
});
