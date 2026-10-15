import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { interpretationTools } from '../apps/server/src/conversation/tools.ts';
import { parseConsequences } from '../packages/protocol/src/interpretation.ts';

test('current owner interpretation establishes durable bounded peer coordination without IDs in goals', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'Ada owner coordination ')), path = join(dir, 'ada.sqlite');
  let store = new ConversationStore(path);
  try {
    const create = (goal: string, extra = {}) => store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), model: 'fixture', goal, ...extra })[0]!;
    const peer = create('Preserve the open task thread.'), unrelated = create('Private unrelated work.');
    const owner = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'Reset Settings scroll and coordinate with the navigation task.' };
    store.accept(owner);
    const request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: owner.content }], tools: interpretationTools });
    store.interpretation.prepare(owner.commandId, request);
    const consequence = { kind: 'start', goal: 'Reset Settings scroll.', span: { start: 0, end: owner.content.length, quote: owner.content }, coordinateWith: [{ taskId: peer.id, revision: peer.revision }] };
    const handled = store.interpretation.commit(owner.commandId, request.id, [consequence]), senderId = handled.taskIds[0]!;
    assert.deepEqual(store.interpretation.commit(owner.commandId, request.id, [consequence]), handled);
    assert.equal(store.work.snapshot().tasks.length, 3, 'Replaying creation does not duplicate tasks or links.');
    assert.deepEqual(store.work.coordination(senderId).tasks.map(task => task.id).sort(), [senderId, peer.id].sort());
    assert.ok(store.work.coordination(peer.id).tasks.some(task => task.id === senderId));
    assert.ok(!store.work.coordination(unrelated.id).tasks.some(task => task.id === senderId));
    store.close(); store = new ConversationStore(path);
    assert.ok(store.work.coordination(senderId).tasks.some(task => task.id === peer.id), 'The source-backed link survives reopen.');
    const claims = [store.work.claim()!, store.work.claim()!, store.work.claim()!], claim = claims.find(item => item.taskId === senderId)!;
    const send = (id = peer.id) => store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'send_task_message', resources: [], request: {
      taskId: id, revision: store.work.task(id)!.revision, parentRevision: store.work.task(senderId)!.revision, message: 'Preserve the Settings scroll change when integrating.' } }, randomUUID()).attempt;
    const sent = send(); store.work.coordinate(claim, sent.id);
    assert.equal(store.work.coordination(peer.id).messages[0]?.fromTaskId, senderId);
    const wrong = send(unrelated.id); assert.throws(() => store.work.coordinate(claim, wrong.id), /family|related/);
    store.work.observe({ id: randomUUID(), attemptId: wrong.id, outcome: 'failed', result: {}, released: true });
    store.work.apply({ kind: 'pause', commandId: randomUUID(), taskId: peer.id, revision: store.work.task(peer.id)!.revision });
    assert.ok(store.work.coordination(senderId).tasks.some(task => task.id === peer.id), 'A paused peer can be inspected without resuming it.');
    const paused = send(); assert.throws(() => store.work.coordinate(claim, paused.id), /paused/);
    store.work.observe({ id: randomUUID(), attemptId: paused.id, outcome: 'failed', result: {}, released: true });
    const observer = new Database(path);
    try { observer.prepare('INSERT INTO erased_task(task_id) VALUES(?)').run(peer.id); }
    finally { observer.close(); }
    assert.ok(!store.work.coordination(senderId).tasks.some(task => task.id === peer.id), 'Erased work is excluded even before it is stopped.');
    store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: peer.id, revision: store.work.task(peer.id)!.revision });
    assert.ok(!store.work.coordination(senderId).tasks.some(task => task.id === peer.id), 'Stopped peers are not offered as coordination targets.');
    const stopped = send(); assert.throws(() => store.work.coordinate(claim, stopped.id), /related|stopped/);
    store.work.observe({ id: randomUUID(), attemptId: stopped.id, outcome: 'failed', result: {}, released: true });
  } finally { store.close(); await rm(dir, { recursive: true, force: true }); }
});

test('coordination references require unique current owner roots and reject invalid creation atomically', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'Ada owner coordination ')), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    const root = store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Existing work.', model: 'fixture' })[0]!;
    const child = store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Child work.', model: 'fixture', parent: { id: root.id, revision: root.revision } })[0]!;
    const stopped = store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Stopped work.', model: 'fixture' })[0]!;
    store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: stopped.id, revision: stopped.revision });
    const review = store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Automatic review.', model: 'fixture' }, 'memory-review')[0]!;
    const priorRootRevision = store.work.task(root.id)!.revision;
    store.work.apply({ kind: 'steer', commandId: randomUUID(), taskId: root.id, revision: priorRootRevision, goal: 'Owner changed the existing work.' });
    const content = 'Coordinate this new task with the other one.', span = { start: 0, end: content.length, quote: content };
    for (const references of [[{ taskId: child.id, revision: child.revision }], [{ taskId: stopped.id, revision: store.work.task(stopped.id)!.revision }], [{ taskId: review.id, revision: review.revision }], [{ taskId: root.id, revision: priorRootRevision }], [{ taskId: root.id, revision: store.work.task(root.id)!.revision + 1 }], [{ taskId: randomUUID(), revision: 1 }]]) {
      const owner = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content };
      store.accept(owner);
      const request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content }], tools: interpretationTools });
      store.interpretation.prepare(owner.commandId, request);
      assert.throws(() => store.interpretation.commit(owner.commandId, request.id, [{ kind: 'start', goal: 'New work.', span, coordinateWith: references }]), /coordination|revision|Unknown task|intent changed/i);
      assert.equal(store.work.snapshot().tasks.length, 4);
      store.interpretation.fail(owner.commandId, request.id, 'Expected rejected fixture.');
    }
    const ref = { taskId: root.id, revision: root.revision };
    for (const coordinateWith of [[ref, ref], [{ ...ref, revision: 0 }], [{ ...ref, arbitrary: true }], new Array(21).fill(ref)]) {
      assert.throws(() => parseConsequences([{ kind: 'start', goal: 'New work.', span, coordinateWith }], content), /Invalid/);
    }
  } finally { store.close(); await rm(dir, { recursive: true, force: true }); }
});
