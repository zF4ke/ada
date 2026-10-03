import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextHandoff, contextPressure } from '../apps/server/src/work/context.ts';
import { contextHistoryForModel, knowledgeForModel, knowledgeToolResultForModel } from '../apps/server/src/knowledge/presentation.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';
import { sourceManifest } from '../apps/server/src/self-change/base.ts';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';

test('context pressure uses route capacity and measured usage without inventing unknown capacity', () => {
  const request = { messages: [{ role: 'user' as const, content: 'x'.repeat(20000) }], tools: [] };
  assert.equal(contextPressure(request, undefined, []), false);
  assert.equal(contextPressure(request, 0, []), false);
  assert.equal(contextPressure(request, 12000, []), true);
  assert.equal(contextPressure(request, 12000, [{ bytes: 20000, tokens: 5000, scope: 'request' }]), false);
  assert.equal(contextPressure(request, 12000, [{ bytes: 20000, tokens: 14000, scope: 'request' }]), true);
  assert.equal(contextPressure(request, 1000000, [{ bytes: 20000, tokens: 14000, scope: 'request' }]), false);
});

test('task compaction reserves each model output allowance within the same context window', () => {
  const request = { messages: [{ role: 'user' as const, content: 'x'.repeat(40000) }], tools: [] };
  assert.equal(contextPressure(request, 32768, [], 2048), false);
  assert.equal(contextPressure(request, 32768, [], 16384), true);
  assert.equal(contextPressure(request, 65536, [], 16384), false);
  const measured = [{ bytes: 40000, tokens: 12000, scope: 'request' }];
  assert.equal(contextPressure(request, 32768, measured, 8192), false);
  assert.equal(contextPressure(request, 32768, measured, 20480), true);
});

test('invalid usage measurements cannot suppress task compaction', () => {
  const request = { messages: [{ role: 'user' as const, content: 'x'.repeat(40000) }], tools: [] };
  assert.equal(contextPressure(request, 32768, [{ bytes: Infinity, tokens: 1, scope: 'request' }], 16384), true);
  assert.equal(contextPressure(request, 32768, [{ bytes: 40000, tokens: NaN, scope: 'request' }], 16384), true);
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

test('model context references duplicate pinned records without merging revisions or qualifications', () => {
  const record = { kind: 'statement', recordId: 'record', revisionId: 'revision', content: { kind: 'statement', text: 'Qualified owner instruction. '.repeat(150) },
    links: [{ recordId: 'source', revisionId: 'source-revision', span: { start: 0, end: 18, quote: 'Original evidence.' } }], validity: { uncertainty: 'Keep scope unresolved.' } };
  const input = { candidates: [{ record }], previous: { records: [structuredClone(record)], evidence: [structuredClone(record)] },
    other: [{ ...record, revisionId: 'later' }, { ...record, validity: { uncertainty: 'Different qualification.' } }] };
  const retained = JSON.stringify(input), output = knowledgeForModel(input) as typeof input;
  assert.equal(JSON.stringify(input), retained);
  assert.deepEqual(output.candidates[0]!.record, record);
  assert.deepEqual(output.previous.records[0], { kind: 'statement', recordId: 'record', revisionId: 'revision', recordOmitted: true, recordLocation: '$.candidates[0].record' });
  assert.deepEqual(output.other, input.other, 'Different revisions or qualifications retain their own complete record.');
  assert.equal(knowledgeToolResultForModel('inspect_knowledge', input), input);
  assert.ok(JSON.stringify(output).length < retained.length * .7);
});

test('overlapping offers carry each exact passage once without changing retained evidence', () => {
  const passage = { recordId: 'source', revisionId: 'revision', start: 0, end: 100000, text: 'Original 😀 evidence. '.repeat(5000) };
  const record = { kind: 'source', recordId: 'source', revisionId: 'revision', content: { kind: 'source', text: passage.text }, passages: [passage] };
  const input = { offer: { candidates: [{ record, passages: [passage] }], previous: { records: [record], evidence: [record], passages: [passage] } } };
  const retained = JSON.stringify(input), projected = knowledgeForModel(input), serialized = JSON.stringify(projected);
  assert.equal(JSON.stringify(input), retained);
  assert.ok(serialized.length < retained.length / 4, 'Repeated candidate/previous/evidence passages must not overflow the route input.');
  const result = projected as typeof input;
  const excerpt = result.offer.candidates[0]!.record.passages[0]!;
  assert.equal(excerpt.text, passage.text.slice(excerpt.start, excerpt.end));
  assert.ok(excerpt.text.length <= 4000);
  assert.equal(result.offer.previous.passages[0]!.text, '');
  assert.equal(result.offer.previous.passages[0]!.end, excerpt.end);
  assert.equal((result.offer.previous.passages[0] as { complete?: boolean }).complete, false);
  assert.ok(serialized.includes('textLocation'));
  assert.equal(result.offer.previous.passages[0]!.revisionId, passage.revisionId);
});

test('large retained knowledge leaves room for task execution instead of repeated compaction', () => {
  const records = Array.from({ length: 24 }, (_, index) => {
    const text = `Evidence ${index}: ${'Original 😀 source. '.repeat(2000)}`;
    const passage = { recordId: `record-${index}`, revisionId: `revision-${index}`, start: 0, end: text.length, text, totalLength: text.length, complete: true, offsetUnit: 'utf16' as const };
    return { recordId: passage.recordId, revisionId: passage.revisionId, kind: 'source', content: { kind: 'source', text }, passages: [passage] };
  });
  const input = { activation: { records, evidence: records, passages: records.flatMap(record => record.passages) } };
  const canonical = JSON.stringify(input), projected = knowledgeForModel(input) as typeof input;
  assert.equal(JSON.stringify(input), canonical);
  let supplied = 0;
  for (const record of projected.activation.records) {
    const original = records.find(item => item.recordId === record.recordId)!, passage = record.passages[0]!;
    assert.equal(passage.text, original.content.text.slice(passage.start, passage.end));
    assert.equal(passage.complete, false);
    assert.equal(passage.totalLength, original.content.text.length);
    assert.ok(!/[\uD800-\uDBFF]$/.test(passage.text), 'Never split an original Unicode character.');
    assert.equal(record.content.text, '');
    supplied += passage.text.length;
  }
  assert.ok(supplied <= 64000);
  const request = { messages: [{ role: 'system' as const, content: 'x'.repeat(22000) }, { role: 'user' as const, content: JSON.stringify(projected) }, { role: 'tool' as const, content: 'x'.repeat(8000) }], tools: [] };
  assert.equal(contextPressure(request, 258400, []), false, 'Reading one retained observation must leave execution tools available.');
});

test('passage projection keeps differing revisions, ranges and conflicting text', () => {
  const original = { recordId: 'source', revisionId: 'one', start: 0, end: 3, text: 'one' };
  const input = [original, { ...original, revisionId: 'two' }, { ...original, start: 1 }, { ...original, text: 'two' }];
  const projected = knowledgeForModel(input);
  assert.deepEqual(projected, input);
});

test('explicit knowledge inspections retain their requested range rather than repeating preview paging', () => {
  const text = 'Original inspected source. '.repeat(400);
  const value = { recordId: 'record', revisionId: 'revision', kind: 'source', content: { kind: 'source', text: '' },
    passages: [{ recordId: 'record', revisionId: 'revision', start: 5000, end: 5000 + text.length, text, totalLength: 30000, complete: false, offsetUnit: 'utf16' }], nextOffset: 5000 + text.length };
  assert.equal(knowledgeToolResultForModel('inspect_knowledge', value), value);
  const preview = knowledgeToolResultForModel('search_knowledge', value) as typeof value;
  assert.ok(preview.passages[0]!.text.length < text.length);
  assert.equal(value.passages[0]!.text, text);
});

test('source identity omits file inventory while verifying the complete sealed manifest', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-source-identity-'));
  const id = randomUUID(), proposalId = randomUUID();
  const manifest = { id, proposalId, sourceCommit: 'a'.repeat(40), sourceHash: 'b'.repeat(64),
    metadata: { build: { sourceHash: 'b'.repeat(64) } },
    files: Array.from({ length: 2000 }, (_, i) => ({ path: `file-${i}`, hash: 'c'.repeat(64), bytes: 10 })) };
  const bytes = JSON.stringify(manifest), path = join(directory, 'runtime-releases', id, 'release.json');
  try {
    await mkdir(join(directory, 'runtime-releases', id), { recursive: true });
    await writeFile(path, bytes);
    const reference = { id, hash: createHash('sha256').update(bytes).digest('hex') };
    const result = await sourceManifest(directory, 'runtime-releases', reference);
    assert.equal(result.sourceCommit, manifest.sourceCommit);
    assert.deepEqual(result.metadata, manifest.metadata);
    assert.equal('files' in result, false, 'Model-facing source identity must not carry a huge packaged-file inventory.');
    assert.equal(await import('node:fs/promises').then(fs => fs.readFile(path, 'utf8')), bytes);
    await writeFile(path, JSON.stringify({ ...manifest, files: [] }));
    await assert.rejects(sourceManifest(directory, 'runtime-releases', reference), /manifest changed/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
