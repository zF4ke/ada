import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitTaskContext, planTaskContext } from '../apps/server/src/work/context-projection.ts';

const tools = [{ type: 'function' as const, function: { name: 'read_task_history', description: 'Read retained evidence.', parameters: {} } }];
const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

for (const capacity of [undefined, 1048576]) test(`initial task offers use previews without losing selection identities: ${capacity}`, () => {
  const candidates = Array.from({ length: 91 }, (_, index) => ({
    record: { recordId: `record-${index}`, revisionId: `revision-${index}`, kind: 'statement',
      content: { kind: 'statement', text: 'Retained contextual evidence. '.repeat(100) },
      validity: { uncertainty: 'An inference, not an owner instruction.' } },
    reasons: ['related'], requiredBy: ['record-0'], lineage: [{ recordId: `source-${index}`, revisionId: `source-revision-${index}` }],
  }));
  const context = { clock: { now: 'fixture' }, originalRequest: { text: 'Fix only the reported task spacing.' },
    knowledge: { knowledgeOffer: { id: 'offer', changes: [{ sequence: 12, records: [] }],
      candidates: { guidance: [candidates[0]], candidates } } } };
  const request = { messages: [{ role: 'user' as const, content: JSON.stringify(context) }], tools };
  const original = JSON.stringify(request), projected = fitTaskContext(request, { contextLength: capacity });
  const value = JSON.parse(projected.messages[0]!.content);
  assert.ok(bytes(value.knowledge) <= 64 * 1024, 'An offer must not replay every candidate body merely because the route has a large window.');
  assert.equal(value.knowledge.knowledgeOffer.candidates.candidates.length, 91);
  assert.equal(value.knowledge.knowledgeOffer.candidates.guidance.length, 1);
  assert.deepEqual(value.knowledge.knowledgeOffer.changes, context.knowledge.knowledgeOffer.changes);
  assert.deepEqual(value.originalRequest, context.originalRequest);
  for (const [index, candidate] of value.knowledge.knowledgeOffer.candidates.candidates.entries()) {
    assert.equal(candidate.record.recordId, `record-${index}`);
    assert.equal(candidate.record.revisionId, `revision-${index}`);
    assert.deepEqual(candidate.requiredBy, ['record-0']);
    assert.deepEqual(candidate.lineage, candidates[index]!.lineage);
    assert.equal(candidate.record.validity.uncertainty, candidates[index]!.record.validity.uncertainty);
    assert.equal(candidate.record.recordPreview, true);
    assert.equal(candidate.record.passages, undefined); assert.equal(candidate.record.sourceInspection, undefined);
    assert.deepEqual(candidate.record.retrieval, { tool: 'inspect_knowledge', recordId: `record-${index}`, revisionId: `revision-${index}` });
  }
  assert.equal(JSON.stringify(request), original, 'Canonical offers remain unchanged.');
});

test('a recent large successful read has a bounded preview and exact retrieval even with unknown capacity', () => {
  const request = { messages: [{ role: 'assistant' as const, content: null,
    tool_calls: [{ id: 'read', type: 'function' as const, function: { name: 'run_shell', arguments: '{"command":"read source"}' } }] },
  { role: 'tool' as const, tool_call_id: 'read', content: JSON.stringify({ operationId: 'operation', outcome: 'succeeded',
    result: { exitCode: 0, stdout: 'Original source. '.repeat(30000), stderr: '' } }) }], tools };
  const original = JSON.stringify(request), projected = fitTaskContext(request, {});
  assert.ok(bytes(projected) < 48 * 1024);
  assert.equal(projected.messages[0], request.messages[0]);
  const result = JSON.parse(String(projected.messages[1]!.content));
  assert.equal(result.operationId, 'operation');
  assert.equal(result.result.exitCode, 0);
  assert.deepEqual(result.retrieval, { tool: 'read_task_history', operationId: 'operation', offset: 0 });
  assert.equal(JSON.stringify(request), original);
});

test('a long native history requests a handoff before a large hard window fills without setting an output ceiling', () => {
  const messages = Array.from({ length: 12 }, (_, index) => ({ role: 'assistant' as const, content: null,
    tool_calls: [{ id: `call-${index}`, type: 'function' as const, function: { name: 'run_shell', arguments: JSON.stringify({ command: 'x'.repeat(12000) }) } }] }));
  const request = { messages, tools };
  assert.deepEqual(planTaskContext(request, { contextLength: 1048576 }, { allowCompaction: true, preferredInputTokens: 32768 }), { compact: true });
  assert.equal('generation' in request, false);
  const recent = { ...request, messages: messages.slice(-2) };
  assert.equal(planTaskContext(recent, { contextLength: 1048576 }, { allowCompaction: true, preferredInputTokens: 1024 }).compact, false,
    'Preferred size must not discard a small recent native exchange.');
});

test('dense offers preserve their decision contract when optional prose cannot fit', () => {
  const candidates = Array.from({ length: 200 }, (_, index) => ({
    record: { recordId: `record-${index}`, revisionId: `revision-${index}`, kind: 'statement',
      content: { kind: 'statement', mode: 'instruction', uncertainty: 'asserted', text: 'Contextual guidance. '.repeat(100) } },
    reasons: ['instruction'], requiredBy: ['root'], lineage: [] }));
  const changes = [{ sequence: 123, records: [{ recordId: 'changed', revisionId: 'changed-revision' }] }];
  const request = { messages: [{ role: 'user' as const, content: JSON.stringify({ clock: { now: 'fixture' },
    knowledge: { knowledgeOffer: { id: 'offer', through: 123, moreChanges: false, changes, candidates: { guidance: candidates, candidates: [] } } } }) }], tools };
  const projected = fitTaskContext(request, { contextLength: 65536 }, 0.25);
  const value = JSON.parse(projected.messages[0]!.content).knowledge;
  assert.deepEqual(value.knowledgeOffer.changes, changes);
  assert.equal(value.knowledgeOffer.candidates.guidance.length, 200);
  assert.ok(value.knowledgeOffer.candidates.guidance.every((candidate: { requiredBy: string[]; reasons: string[] }) => candidate.requiredBy[0] === 'root' && candidate.reasons[0] === 'instruction'));
  assert.throws(() => fitTaskContext(request, { contextLength: 32768 }), /cannot fit/);
});

test('recent receipt previews respect serialized bytes for escaped control characters', () => {
  const request = { messages: [{ role: 'assistant' as const, content: null, tool_calls: [{ id: 'read', type: 'function' as const,
    function: { name: 'run_shell', arguments: '{}' } }] }, { role: 'tool' as const, tool_call_id: 'read', content: JSON.stringify({
    operationId: 'operation', outcome: 'succeeded', result: { exitCode: 0, stdout: '\u0000'.repeat(40000) } }) }], tools };
  const projected = fitTaskContext(request, {});
  assert.ok(bytes(projected.messages[1]) <= 32 * 1024);
});

test('minimum offer contract omits quotations before rejecting a small context', () => {
  const request = { messages: [{ role: 'user' as const, content: JSON.stringify({ clock: { now: 'fixture' }, knowledge: {
    knowledgeOffer: { id: 'offer', changes: [{ sequence: 123, records: [] }], candidates: { guidance: [{
      record: { recordId: 'instruction', revisionId: 'revision', kind: 'statement', content: { kind: 'statement', mode: 'instruction', uncertainty: 'asserted', text: 'Read this instruction.' },
        links: [{ role: 'derived_from', recordId: 'source', revisionId: 'source-revision', span: { start: 0, end: 30000, quote: 'x'.repeat(30000) } }] },
      reasons: ['instruction'], requiredBy: [], lineage: [] }], candidates: [] } } } }) }], tools };
  const projected = fitTaskContext(request, { contextLength: 8192 });
  const offer = JSON.parse(projected.messages[0]!.content).knowledge.knowledgeOffer;
  assert.equal(offer.changes[0].sequence, 123);
  const link = offer.candidates.guidance[0].record.links[0];
  assert.equal(link.span.start, 0); assert.equal(link.span.end, 30000);
  assert.ok(link.span.quoteOmitted || link.span.quoteTruncated);
  assert.ok(!link.span.quote || link.span.quote.length < 30000);
  assert.equal(link.revisionId, 'source-revision');
});
