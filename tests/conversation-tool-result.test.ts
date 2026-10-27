import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boundedInterpreterToolResult } from '../apps/server/src/conversation/tool-result.ts';
import { readConversationTool } from '../apps/server/src/conversation/retrieval.ts';
import type { RecallReceipt } from '../packages/protocol/src/retrieval.ts';
import { randomUUID } from 'node:crypto';

test('expanded search hydration audits fit a bounded preview and retain omission counts', () => {
  const value = { memorySequence: 7, guidance: [], candidates: [{ record: { recordId: randomUUID(), revisionId: randomUUID(), kind: 'source', content: { kind: 'source', text: 'A useful source.' }, links: [] } }],
    coverage: { limited: true, hydrationOmissions: Array.from({ length: 181 }, () => ({ recordId: randomUUID(), revisionId: randomUUID(), requiredBy: [randomUUID()], reasons: ['related'] })) } };
  const before = JSON.stringify(value);
  const result = boundedInterpreterToolResult('search_knowledge', value, 16384) as typeof value & { coverage: { hydrationOmissionsOmitted: number } };
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 16384);
  assert.ok(result.coverage.hydrationOmissions.length > 0);
  assert.equal(result.coverage.hydrationOmissions.length + result.coverage.hydrationOmissionsOmitted, 181);
  assert.equal(result.coverage.limited, true); assert.equal(JSON.stringify(value), before);
  assert.equal(result.candidates[0]!.record.revisionId, value.candidates[0]!.record.revisionId);
});

test('smaller previews add omitted references to the earlier omission count', () => {
  const value = { references: Array.from({ length: 20 }, (_, index) => ({ recordId: `${'r'.repeat(60)}-${index}`, revisionId: `${'v'.repeat(60)}-${index}` })), referencesOmitted: 30 };
  const result = boundedInterpreterToolResult('search_knowledge', value, 1024) as typeof value;
  assert.ok(result.references.length < value.references.length);
  assert.equal(result.references.length + result.referencesOmitted, 50);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 1024);
});

test('expanded recall audit gaps fit the tool budget without failing the conversation', () => {
  const references = Array.from({ length: 15 }, (_, index) => ({ recordId: `record-${index}`, revisionId: `revision-${index}` }));
  const receipt: RecallReceipt = {
    id: 'expanded-receipt', scope: { commandId: 'current-input' }, createdAt: '2026-10-26', checkedAt: '2026-10-26', memorySequence: 1,
    mode: 'expanded', facets: [{ id: 'server', query: 'private server', status: 'unresolved', evidence: references }],
    evidence: references.map(reference => ({ ...reference, kind: 'source', reasons: ['direct'], requiredBy: ['server'], passages: [], capturedAt: '2026-10-26', revisedAt: '2026-10-26', state: 'retrieved', freshness: 'current' })),
    gaps: Array.from({ length: 52 }, (_, index) => ({ kind: 'required-evidence', facetId: 'server', message: `Inspect original evidence ${index} before drawing a conclusion.`, references: [references[index % references.length]!] })),
    budget: { maximumQueries: 5, maximumRounds: 3, maximumCandidates: 50, maximumHydratedBytes: 64000, maximumInputTokens: 8000, maximumElapsedMs: 5000 },
    spent: { queries: 5, rounds: 3, candidates: 15, hydratedBytes: 20000, estimatedInputTokens: 5000, elapsedMs: 1000 },
    coverage: { eligible: 15, embedded: 0, generation: null, lexicalSequence: 1, retrieved: 15, inspected: 0, used: 0, exhaustive: false },
    stopReason: 'budget', freshness: 'current', unreadDependencies: references.slice(0, 8),
  };
  const value = { candidates: [], guidance: [], recall: receipt }, original = JSON.stringify(value);
  const result = boundedInterpreterToolResult('search_knowledge', value, 2048) as { recall: { id: string; totalGaps: number; gaps: unknown[]; stopReason: string } };
  assert.ok(Buffer.byteLength(JSON.stringify(result)) <= 2048);
  assert.equal(result.recall.id, receipt.id); assert.equal(result.recall.totalGaps, 52);
  assert.equal(result.recall.stopReason, 'budget'); assert.ok(result.recall.gaps.length > 0);
  assert.equal(JSON.stringify(value), original, 'The retained audit must keep all original gap references.');
});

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
