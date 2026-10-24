import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { ConversationStore } from '../apps/server/src/store.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { interpretationTools } from '../apps/server/src/conversation/tools.ts';
import { publicHandling } from '../apps/server/src/conversation/handling-presentation.ts';
import type { FollowThroughHandling } from '../apps/server/src/conversation/store.ts';

function message(store: ConversationStore, content: string, start = false) {
  const commandId = randomUUID();
  store.accept({ version: 1, commandId, conversationId: 'main', content });
  const request = parseModelRequest({ id: randomUUID(), model: 'fixture', tools: interpretationTools, messages: [{ role: 'user', content }] });
  store.interpretation.prepare(commandId, request);
  const span = { start: 0, end: content.length, quote: content };
  const handling = store.interpretation.commit(commandId, request.id, start
    ? [{ kind: 'start', goal: 'Find the total', span }] : [{ kind: 'reply', text: 'I retained your correction.', span }]);
  return { commandId, taskId: handling.taskIds[0] };
}

test('public handling retains every protocol field while excluding inference and unknown bookkeeping', () => {
  const value = { commandId: 'command', revision: 4, status: 'failed' as const, consequences: [], taskIds: ['task'],
    taskReplies: [{ ordinal: 0, taskId: 'task' }], knowledgeIds: ['knowledge'], error: 'Readable error',
    deleted: true as const, stopped: true as const, retryAt: '2026-10-15T05:00:00Z',
    followThrough: { request: 'private inference' }, followThroughEligible: ['task'], futureInternalField: 'private' };
  assert.deepEqual(publicHandling(value), {
    commandId: value.commandId, revision: 4, status: 'failed', consequences: [], taskIds: ['task'],
    taskReplies: value.taskReplies, knowledgeIds: ['knowledge'], error: 'Readable error', deleted: true, stopped: true, retryAt: value.retryAt,
  });
});

test('large legacy follow-through receipts survive restart without entering desktop or history responses', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-handling-presentation-')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path);
  try {
    const source = message(store, 'What is the measured total?', true);
    const claim = store.work.claim(); assert.ok(claim);
    // Legacy results without a final answer still use the compatibility follow-through path.
    store.work.advance(claim, 'completed', { result: { measuredTotal: 42 } }, null);
    const job = store.interpretation.prepareFollowThrough('Owner-facing answer instructions')!;
    const receipt = `internal-receipt-marker:${'x'.repeat(500_000)}`;
    const continued = store.interpretation.continueFollowThrough(job, [...job.request.messages,
      { role: 'assistant', content: null, tool_calls: [{ id: 'read', type: 'function', function: { name: 'inspect_task_progress', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'read', content: receipt },
    ])!;
    assert.equal(store.interpretation.prepareFollowThrough('Instructions')!.request.messages.at(-1)!.content, receipt);
    assert.equal(store.interpretation.commitFollowThrough(continued, 'Your measured total is 42.'), true);
    const later = message(store, 'Please keep that answer.');
    const eventReader = new Database(path, { readonly: true });
    try {
      const events = eventReader.prepare("SELECT value FROM client_event WHERE kind='input.handled'").all();
      assert.doesNotMatch(JSON.stringify(events), /internal-receipt-marker|followThrough|followThroughEligible/);
    } finally { eventReader.close(); }
    const responses = [store.snapshot(), store.snapshot({ limit: 10 }), store.events(0), store.interpretation.history(later.commandId)];
    for (const response of responses) {
      const text = JSON.stringify(response);
      assert.doesNotMatch(text, /internal-receipt-marker|followThrough|followThroughEligible/);
      assert.ok(text.length < 40_000);
    }
    const publicValue = store.snapshot().handling!.find(item => item.commandId === source.commandId)!;
    assert.deepEqual(publicValue.taskReplies, [{ ordinal: 1, taskId: source.taskId }]);
    assert.equal((publicValue.consequences.at(-1) as { text: string }).text, 'Your measured total is 42.');
    const reopened = new ConversationStore(path);
    try {
      const internal = reopened.interpretation.get(source.commandId) as FollowThroughHandling;
      assert.equal(internal.followThrough![source.taskId!]!.job.request.messages.at(-1)!.content, receipt);
      assert.equal(internal.followThrough![source.taskId!]!.committed, true);
    } finally { reopened.close(); }
  } finally { store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
