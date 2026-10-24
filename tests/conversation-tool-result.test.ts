import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundedInterpreterToolResult } from '../apps/server/src/conversation/tool-result.ts';
import { readConversationTool } from '../apps/server/src/conversation/retrieval.ts';

test('large knowledge result becomes a bounded preview with exact inspectable references', () => {
  const text = 'Original 😀 evidence. '.repeat(5000);
  const value = { memorySequence: 42, coverage: { limited: false, missingDirectIds: [] }, candidates: Array.from({ length: 20 }, (_, index) => ({
    record: { recordId: `record-${index}`, revisionId: `revision-${index}`, kind: 'source', content: { kind: 'source', text }, links: [] },
    passages: [{ recordId: `record-${index}`, revisionId: `revision-${index}`, start: 0, end: text.length, text, totalLength: text.length, complete: true, offsetUnit: 'utf16' }],
  })) };
  const before = JSON.stringify(value), result = boundedInterpreterToolResult('search_knowledge', value, 8000) as typeof value & { candidatesOmitted: number; toolResultPreview: boolean; retrieval: string };
  assert.equal(JSON.stringify(value), before);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 8000);
  assert.equal(result.memorySequence, 42); assert.equal(result.toolResultPreview, true); assert.ok(result.candidatesOmitted > 0);
  assert.equal(result.coverage.limited, true);
  const first = result.candidates[0]!; assert.equal(first.record.recordId, 'record-0'); assert.equal(first.record.revisionId, 'revision-0');
  const passage = first.passages[0]! as typeof first.passages[0] & { previewTruncated: boolean; nextOffset: number; originalEnd: number };
  assert.equal(passage.text, text.slice(passage.start, passage.end)); assert.equal(passage.nextOffset, passage.end);
  assert.equal(passage.originalEnd, text.length); assert.equal(passage.complete, false); assert.equal(passage.previewTruncated, true);
  assert.ok(!/[\uD800-\uDBFF]$/.test(passage.text)); assert.match(result.retrieval, /inspect_knowledge/);
});

test('history previews preserve command identities and page omitted entries without skipping them', () => {
  const value = { direction: 'before', nextCursor: null, items: Array.from({ length: 12 }, (_, index) => ({ commandId: `command-${index}`, sequence: 100 - index,
    receivedAt: '2026-10-03', content: 'Source '.repeat(12000), handling: { taskId: `task-${index}`, status: 'handled' } })) };
  const before = JSON.stringify(value), result = boundedInterpreterToolResult('conversation_history', value, 2200) as typeof value & { itemsOmitted: number };
  assert.equal(JSON.stringify(value), before); assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 2200);
  assert.equal(result.items[0]!.commandId, 'command-0'); assert.equal(result.items[0]!.handling.taskId, 'task-0');
  assert.equal(result.nextCursor, result.items.at(-1)!.sequence); assert.ok(result.itemsOmitted > 0);
});

test('explicit passage inspection retains UTF-16 bounds and supplies a continuation offset', () => {
  const text = '😀'.repeat(10000), value = { recordId: 'record', revisionId: 'revision', nextOffset: null,
    passages: [{ recordId: 'record', revisionId: 'revision', start: 300, end: 300 + text.length, text, totalLength: 50000, complete: false, offsetUnit: 'utf16' }] };
  const result = boundedInterpreterToolResult('inspect_knowledge', value, 1024) as typeof value;
  assert.equal(result.recordId, value.recordId); assert.equal(result.revisionId, value.revisionId);
  assert.equal(result.passages[0]!.text, text.slice(0, result.passages[0]!.end - 300));
  assert.equal(result.nextOffset, result.passages[0]!.end); assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 1024);
});

test('experience and progress previews keep task and operation evidence distinct from prose', () => {
  const value = { task: { id: 'task', revision: 4, goal: 'Goal '.repeat(10000) }, observations: Array.from({ length: 25 }, (_, index) => ({
    operationId: `operation-${index}`, attemptId: `attempt-${index}`, activationId: 'activation', cursor: index + 1, outcome: 'succeeded' })),
    qualification: 'Exposure is not causal credit. '.repeat(1000), nextCursor: null };
  const result = boundedInterpreterToolResult('inspect_task_experience', value, 1600) as typeof value;
  assert.equal(result.task.id, 'task'); assert.equal(result.task.revision, 4); assert.equal(result.observations[0]!.operationId, 'operation-0');
  assert.equal(result.nextCursor, result.observations.at(-1)!.cursor); assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 1600);
  const progress = { taskId: 'task', status: 'running', result: { summary: 'Observation '.repeat(10000), files: [{ path: 'report.txt', hash: 'exact-hash' }] } };
  const projected = boundedInterpreterToolResult('inspect_task_progress', progress, 1024) as typeof progress;
  assert.equal(projected.status, 'running'); assert.deepEqual(projected.result.files, progress.result.files);
});

test('small results remain exact and oversized mandatory references fail without corrupting JSON', () => {
  const small = { unavailable: true }; assert.equal(boundedInterpreterToolResult('inspect_knowledge', small, 1024), small);
  assert.throws(() => boundedInterpreterToolResult('inspect_knowledge', { recordId: 'id'.repeat(2000), revisionId: 'revision' }, 1024), { code: 'input_limit' });
});

test('an unavailable connection lookup returns a serializable tool receipt', async () => {
  const result = await readConversationTool({ knowledge: async () => undefined } as never,
    { id: 'lookup', name: 'inspect_knowledge', arguments: { recordId: 'missing', connectionsAfter: 0 } },
    { commandId: 'fixture', targetId: null }, new AbortController().signal);
  assert.deepEqual(result, { value: { unavailable: true }, rejected: false });
  assert.equal(JSON.stringify(boundedInterpreterToolResult('inspect_knowledge', result.value, 1024)), '{"unavailable":true}');
});

test('a 91k knowledge response fits the interpreter budget without stale omitted-text pointers', () => {
  const text = 'Evidence '.repeat(10200), record = { recordId: 'source', revisionId: 'exact-revision', kind: 'source', content: { kind: 'source', text }, links: [] };
  const value = { candidates: [{ record, lineage: [{ recordId: 'parent', revisionId: 'parent-revision' }], reasons: ['direct'] }], memorySequence: 9 };
  assert.ok(Buffer.byteLength(JSON.stringify(value)) > 91000);
  const before = JSON.stringify(value), result = boundedInterpreterToolResult('search_knowledge', value, 8000) as typeof value & { toolResultPreview: boolean };
  assert.equal(JSON.stringify(value), before); assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 8000);
  assert.deepEqual(result.candidates[0]!.lineage, value.candidates[0]!.lineage);
  assert.equal(result.candidates[0]!.record.revisionId, 'exact-revision');
  assert.equal(JSON.stringify(result).includes('textLocation'), false);
});
