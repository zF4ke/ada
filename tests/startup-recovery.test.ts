import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationStore } from '../apps/server/src/store.ts';

test('startup keeps uncertain released effects on terminal tasks and filters toolkit cleanup separately', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada recovery selection ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  try {
    const id = randomUUID();
    store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: id, goal: 'Reconcile retained effects.', model: 'fixture' });
    const claim = store.work.claim()!;
    const admit = (adapter: string) => store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter, request: {}, resources: [] }, randomUUID()).attempt;
    const certain = admit('model');
    store.work.observe({ id: randomUUID(), attemptId: certain.id, outcome: 'succeeded', released: true, result: {} });
    const uncertain = admit('exec_command');
    store.work.observe({ id: randomUUID(), attemptId: uncertain.id, outcome: 'uncertain', released: true, result: { error: 'Physical ownership ended; effect is unknown.' } });
    store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: id, revision: store.work.task(id)!.revision });
    assert.equal(store.work.task(id)!.status, 'stopped');
    assert.deepEqual(store.work.unsettledAttempts().map(attempt => attempt.id), [uncertain.id]);
    assert.deepEqual(store.work.unsettledAttempts(['register_toolkit', 'toolkit_action'], true), []);
    const readTask = store.work.task.bind(store.work);
    store.work.task = () => { throw new Error('Recovery hydrated a finished task unnecessarily.'); };
    store.work.recover();
    assert.equal(store.work.recoverRateLimits(), 0);
    store.work.task = readTask;
    assert.equal(store.work.task(id)!.status, 'stopped');
    assert.equal(store.work.unsettledAttempts()[0]!.released, true);
  } finally { store.close(); await rm(directory, { recursive: true, force: true }); }
});
