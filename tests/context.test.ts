import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextHandoff, contextPressure } from '../apps/server/src/work/context.ts';
import { contextHistoryForModel, knowledgeForModel } from '../apps/server/src/knowledge/presentation.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';

test('context pressure uses route capacity and measured usage without inventing unknown capacity', () => {
  const request = { messages: [{ role: 'user' as const, content: 'x'.repeat(20000) }], tools: [] };
  assert.equal(contextPressure(request, undefined, []), false);
  assert.equal(contextPressure(request, 0, []), false);
  assert.equal(contextPressure(request, 12000, []), true);
  assert.equal(contextPressure(request, 12000, [{ bytes: 20000, tokens: 5000, scope: 'request' }]), false);
  assert.equal(contextPressure(request, 12000, [{ bytes: 20000, tokens: 14000, scope: 'request' }]), true);
  assert.equal(contextPressure(request, 1000000, [{ bytes: 20000, tokens: 14000, scope: 'request' }]), false);
});

test('handoffs omit native continuation and reject empty or ineffective reduction', () => {
  const previous: ChatMessage[] = [{ role: 'assistant', content: 'x'.repeat(12000), reasoning: 'private-reasoning', native: { connector: 'zen', model: 'fixture', output: [{ private: 'opaque-native-state' }] } }];
  const result = contextHandoff({ note: 'Verify the earlier observation.', nextSteps: ['Read retained evidence.'], references: [] }, previous);
  assert.equal(result.role, 'assistant'); assert.equal(result.native, undefined); assert.equal(result.reasoning, undefined);
  assert.ok(!JSON.stringify(result).includes('private-')); assert.ok(String(result.content).includes('read_task_history'));
  assert.throws(() => contextHandoff({ note: ' ', nextSteps: [], references: [] }, previous), /incomplete/);
  assert.throws(() => contextHandoff({ note: 'x'.repeat(12000), nextSteps: [], references: [] }, previous), /did not reduce/);
});


test('cumulative billing tokens cannot force a small request into compaction', () => {
  const request = { messages: [{ role: 'user' as const, content: 'x'.repeat(73000) }], tools: [] };
  assert.equal(contextPressure(request, 258400, [{ bytes: 110863, tokens: 346291 }]), false);
});


test('selection history carries exact receipts without duplicating current source bodies', () => {
  const original: ChatMessage[] = [{ role: 'assistant', content: null, tool_calls: [{ id: 'selection', type: 'function', function: { name: 'select_knowledge', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'selection', content: JSON.stringify({ id: 'activation', taskId: 'task', taskRevision: 3, reviewedSequence: 4, ready: true,
      decision: { offerId: 'offer', reviews: [{ sequence: 4, disposition: 'uncertain', reason: 'Keep unresolved scope visible.' }] },
      records: [{ recordId: 'source', revisionId: 'revision', content: { kind: 'source', text: 'Original evidence. '.repeat(8000) } }], evidence: [{ text: 'Duplicate source evidence.' }] }) },
    { role: 'tool', tool_call_id: 'inspection', content: 'Keep an explicit inspection unchanged.' }];
  const before = JSON.stringify(original), projected = contextHistoryForModel(original), receipt = JSON.parse(String(projected[1]!.content));
  assert.equal(JSON.stringify(original), before, 'Projection must not mutate retained history.');
  assert.deepEqual(receipt.records, [{ recordId: 'source', revisionId: 'revision' }]);
  assert.equal(receipt.decision.reviews[0].disposition, 'uncertain'); assert.equal(receipt.ready, true);
  assert.equal(projected[2], original[2]); assert.ok(JSON.stringify(projected).length < before.length / 20);
});

test('overlapping offers carry each exact passage once without changing retained evidence', () => {
  const passage = { recordId: 'source', revisionId: 'revision', start: 0, end: 100000, text: 'Original 😀 evidence. '.repeat(5000) };
  const record = { kind: 'source', recordId: 'source', revisionId: 'revision', content: { kind: 'source', text: passage.text }, passages: [passage] };
  const input = { offer: { candidates: [{ record, passages: [passage] }], previous: { records: [record], evidence: [record], passages: [passage] } } };
  const retained = JSON.stringify(input), projected = knowledgeForModel(input), serialized = JSON.stringify(projected);
  assert.equal(JSON.stringify(input), retained);
  assert.ok(serialized.length < retained.length / 4, 'Repeated candidate/previous/evidence passages must not overflow the route input.');
  const result = projected as typeof input;
  assert.equal(result.offer.candidates[0]!.record.passages[0]!.text, passage.text);
  assert.equal(result.offer.previous.passages[0]!.text, '');
  assert.ok(serialized.includes('textLocation'));
  assert.equal(result.offer.previous.passages[0]!.revisionId, passage.revisionId);
});

test('passage projection keeps differing revisions, ranges and conflicting text', () => {
  const original = { recordId: 'source', revisionId: 'one', start: 0, end: 3, text: 'one' };
  const input = [original, { ...original, revisionId: 'two' }, { ...original, start: 1 }, { ...original, text: 'two' }];
  const projected = knowledgeForModel(input);
  assert.deepEqual(projected, input);
});
