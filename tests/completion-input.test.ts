import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { ConversationStore } from '../apps/server/src/store.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { Task } from '../packages/protocol/src/work.ts';

async function fixture(run: (store: ConversationStore) => void) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada completion input '));
  const store = new ConversationStore(join(directory, 'ada.sqlite'));
  try { run(store); } finally {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
function input(store: ConversationStore, content: string, targetTaskId?: string) {
  const command = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content, ...(targetTaskId ? { targetTaskId } : {}) };
  store.accept(command);
  return command;
}
function prepare(store: ConversationStore, command: ReturnType<typeof input>) {
  const request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: command.content }], tools: [] });
  store.interpretation.prepare(command.commandId, request);
  return request;
}
function started(store: ConversationStore): Task {
  const source = input(store, 'Implement the requested UI and verify it.');
  const request = prepare(store, source);
  const handled = store.interpretation.commit(source.commandId, request.id, [{ kind: 'start', goal: source.content, span: { start: 0, end: source.content.length, quote: source.content } }]);
  return store.work.task(handled.taskIds[0]!)!;
}
const state = () => ({ version: 1, step: randomUUID(), stage: 'tools', messages: [], proposals: [], result: { verified: true } });

test('newer input defers completion without repeated claims until interpretation resolves it', async () => fixture(store => {
  const task = started(store), claim = store.work.claim()!;
  const newer = input(store, 'One unrelated thought while you work.');
  const saved = state(), deferred = store.work.advance(claim, 'completed', saved, null);
  assert.equal(deferred.status, 'ready');
  assert.deepEqual(deferred.continuation, { ...saved, ownerInput: true });
  assert.match(deferred.waitReason!, /newer message/);
  assert.equal(store.work.claim(), undefined);
  assert.equal(store.work.claim(), undefined);
  const request = prepare(store, newer);
  assert.equal(store.work.claim(), undefined, 'Interpreting still blocks completion');
  store.interpretation.commit(newer.commandId, request.id, [{ kind: 'reply', text: 'Understood.', span: { start: 0, end: newer.content.length, quote: newer.content } }]);
  const resumed = store.work.claim()!; assert.equal(resumed.taskId, task.id);
  assert.equal(store.work.advance(resumed, 'completed', saved, null).status, 'completed');
}));

test('steering accepted during deferred completion supersedes the old finish', async () => fixture(store => {
  const task = started(store), claim = store.work.claim()!;
  const newer = input(store, 'Also verify notification sound.', task.id);
  store.work.advance(claim, 'completed', state(), null);
  const request = prepare(store, newer), current = store.work.task(task.id)!;
  store.interpretation.commit(newer.commandId, request.id, [{ kind: 'steer', taskId: task.id, revision: current.revision,
    goal: 'Implement UI, verify it and verify notification sound.', span: { start: 0, end: newer.content.length, quote: newer.content } }]);
  assert.throws(() => store.work.advance(claim, 'completed', state(), null), /superseded/);
  assert.match(store.work.task(task.id)!.goal, /notification sound/);
  assert.equal(store.work.task(task.id)!.status, 'ready');
  assert.equal(store.work.claim()!.taskId, task.id);
}));

test('failed interpretation releases completion and does not lose retained finish evidence', async () => fixture(store => {
  const task = started(store), claim = store.work.claim()!;
  const newer = input(store, 'A message whose interpretation fails.');
  const saved = state(); store.work.advance(claim, 'completed', saved, null);
  const request = prepare(store, newer); store.interpretation.fail(newer.commandId, request.id, 'Fixture provider failure.');
  const resumed = store.work.claim()!; assert.equal(resumed.taskId, task.id);
  assert.equal(store.work.advance(resumed, 'completed', saved, null).status, 'completed');
}));

test('input explicitly targeting another task does not prevent this task finishing', async () => fixture(store => {
  const first = started(store), second = started(store), claim = store.work.claim()!;
  const current = store.work.task(claim.taskId)!;
  const other = first.id === current.id ? second : first;
  input(store, 'Please inspect this other task.', other.id);
  assert.equal(store.work.advance(claim, 'completed', state(), null).status, 'completed');
}));
