import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fitTaskContext, planTaskContext, smallerTaskContextFraction } from '../apps/server/src/work/context-projection.ts';
import { conversationInputBytes } from '../apps/server/src/models/context-budget.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';

test('native provider continuity does not compact at an optional preview target but still respects capacity', () => {
  const messages: ChatMessage[] = [{ role: 'system', content: 'Selected task instructions. '.repeat(2500) }, { role: 'user', content: 'Verify the requested change.' }];
  for (let index = 0; index < 10; index++) messages.push(
    { role: 'assistant', content: null, tool_calls: [{ id: `call-${index}`, type: 'function', function: { name: 'read_file', arguments: JSON.stringify({ path: `source-${index}.ts` }) } }] },
    { role: 'tool', tool_call_id: `call-${index}`, content: JSON.stringify({ operationId: randomUUID(), outcome: 'succeeded', result: { text: 'Observed source text. '.repeat(500) } }) });
  const request = { messages, tools: [] }, original = JSON.stringify(request);
  const options = { allowCompaction: true, preferredInputTokens: 24 * 1024 };
  assert.equal(planTaskContext(request, { contextLength: 393216, maxOutputTokens: 32768 }, options).compact, true);
  const native = planTaskContext(request, { contextLength: 393216, maxOutputTokens: 32768 }, { ...options, providerCompactsWorkingHistory: true });
  assert.equal(native.compact, false);
  if (!native.compact) assert.equal(native.request.messages.at(-1)!.content, messages.at(-1)!.content);
  assert.equal(planTaskContext(request, { contextLength: 8192, maxOutputTokens: 2048 }, { ...options, providerCompactsWorkingHistory: true }).compact, true);
  assert.equal(JSON.stringify(request), original);
});

for (const contextLength of [undefined, 1048576]) test(`automatic review working context stays bounded independent of capacity: ${contextLength}`, () => {
  const goal = 'Review the eight original source records.';
  const request = { messages: [{ role: 'user' as const, content: goal }, { role: 'user' as const, content: JSON.stringify({
    clock: { now: 'fixture' }, originalRequest: { text: goal }, knowledge: { candidates: Array.from({ length: 12 }, (_, index) => ({
      recordId: `source-${index}`, revisionId: `revision-${index}`, kind: 'source', content: { kind: 'source', text: 'Original evidence. '.repeat(5000) } })) } }) }], tools: [] };
  const original = JSON.stringify(request), projected = fitTaskContext(request, { contextLength, maxOutputTokens: 16384 }, 1, undefined, 32 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) <= 64 * 1024);
  assert.equal(projected.messages[0]!.content, goal);
  assert.deepEqual(JSON.parse(projected.messages[1]!.content as string).originalRequest, { text: goal });
  assert.equal(JSON.stringify(request), original);
});

test('large tool evidence gets an exact durable receipt without mutating native groups', () => {
  const operationId = randomUUID();
  const call: ChatMessage = { role: 'assistant', content: null, reasoning: 'Keep native reasoning.', local: { baseUrl: 'http://127.0.0.1:1234/v1', model: 'fixture' },
    tool_calls: [{ id: 'read', type: 'function', function: { name: 'read_file', arguments: '{"path":"large.txt"}' } }] };
  const request = { messages: [{ role: 'user' as const, content: 'Read the complete original evidence.' }, call,
    { role: 'tool' as const, tool_call_id: 'read', content: JSON.stringify({ operationId, outcome: 'succeeded', result: { path: 'large.txt', hash: 'a'.repeat(64), bytes: 1000000, text: '😀'.repeat(250000) } }) }], tools: [] };
  const original = JSON.stringify(request), projected = fitTaskContext(request, { contextLength: 32768, maxOutputTokens: 2048 });
  assert.equal(JSON.stringify(request), original);
  assert.equal(projected.messages[1], call);
  assert.equal(projected.messages[2]!.tool_call_id, 'read');
  const receipt = JSON.parse(projected.messages[2]!.content as string);
  assert.equal(receipt.operationId, operationId); assert.equal(receipt.resultOmitted, true);
  assert.equal(receipt.result.hash, 'a'.repeat(64));
  assert.deepEqual(receipt.retrieval, { tool: 'read_task_history', operationId, offset: 0 });
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) <= conversationInputBytes(32768, 2048));
});

test('task goal and native tool arguments cannot be silently truncated', () => {
  const request = { messages: [{ role: 'user' as const, content: 'x'.repeat(100000) }], tools: [] };
  assert.throws(() => fitTaskContext(request, { contextLength: 8192, maxOutputTokens: 2048 }), /task goal/);
  const source = { messages: [{ role: 'user' as const, content: JSON.stringify({ clock: { now: 'fixture' }, originalRequest: { text: 'x'.repeat(100000) }, knowledge: {} }) }], tools: [] };
  assert.throws(() => fitTaskContext(source, { contextLength: 8192, maxOutputTokens: 2048 }), /task goal/);
});

test('task knowledge inspections carry bounded exact revision ranges and continuation offsets', () => {
  const text = '😀'.repeat(100000);
  const request = { messages: [{ role: 'assistant' as const, content: null,
    tool_calls: [{ id: 'inspect', type: 'function' as const, function: { name: 'inspect_knowledge', arguments: '{"recordId":"source","revisionId":"revision","start":0}' } }] },
  { role: 'tool' as const, tool_call_id: 'inspect', content: JSON.stringify({ recordId: 'source', revisionId: 'revision', start: 0, end: text.length, text }) }], tools: [] };
  const projected = fitTaskContext(request, { contextLength: 32768, maxOutputTokens: 2048 });
  const preview = JSON.parse(projected.messages[1]!.content as string);
  assert.equal(preview.recordId, 'source'); assert.equal(preview.revisionId, 'revision');
  assert.equal(preview.complete, false); assert.equal(preview.nextOffset, preview.text.length);
  assert.equal(preview.text, text.slice(0, preview.nextOffset));
  assert.equal(String(request.messages[1]!.content).includes(text), true);
});

test('task projection preserves small contexts and bounds oversized initial knowledge', () => {
  const small = { messages: [{ role: 'user' as const, content: JSON.stringify({ clock: 'The owner supplied JSON.', knowledge: { constraint: 'Keep my exact goal.' } }) }], tools: [] };
  assert.equal(fitTaskContext(small, { contextLength: 32768, maxOutputTokens: 2048 }), small);
  const request = { ...small, messages: [...small.messages, { role: 'user' as const, content: JSON.stringify({ clock: { now: 'fixture' },
    originalRequest: { text: 'The precise owner constraint.', attachments: [{ recordId: 'image', revisionId: 'image-revision', mediaType: 'image/png' }] },
    knowledge: { activation: { records: [{ recordId: 'record', revisionId: 'revision', kind: 'source', content: { kind: 'source', text: '😀'.repeat(250000) } }] } } }) }] };
  const original = JSON.stringify(request), projected = fitTaskContext(request, { contextLength: 32768, maxOutputTokens: 2048 });
  assert.equal(JSON.stringify(request), original); assert.equal(projected.messages[0], small.messages[0]);
  const preview = JSON.parse(projected.messages[1]!.content);
  assert.deepEqual(preview.originalRequest, { text: 'The precise owner constraint.', attachments: [{ recordId: 'image', revisionId: 'image-revision', mediaType: 'image/png' }] });
  assert.equal(preview.knowledge.activation.records[0].recordId, 'record');
  assert.equal(preview.knowledge.activation.records[0].revisionId, 'revision');
  assert.ok(preview.toolResultPreview || preview.knowledge.toolResultPreview);
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) <= conversationInputBytes(32768, 2048));
});

test('input-limit recovery has at most two smaller optional projections', () => {
  assert.equal(smallerTaskContextFraction(), 0.5);
  assert.equal(smallerTaskContextFraction(0.5), 0.25);
  assert.equal(smallerTaskContextFraction(0.25), undefined);
});


test('exact message calibration admits measured context while new schema bytes remain conservative', () => {
  const request = { messages: [{ role: 'system' as const, content: 'a'.repeat(36000) }, { role: 'user' as const, content: 'b'.repeat(18000) }], tools: [] };
  const limits = { contextLength: 32768, maxOutputTokens: 8192, outputReserveTokens: 8192 };
  assert.throws(() => fitTaskContext(request, limits), /cannot fit/);
  assert.equal(fitTaskContext(request, limits, 1, .3125), request);
  const changed = { ...request, tools: [{ type: 'function' as const, function: { name: 'new_schema', description: 's'.repeat(24000), parameters: {} } }] };
  assert.throws(() => fitTaskContext(changed, limits, 1, .3125), /cannot fit/, 'Message calibration cannot discount a new tool schema.');
  assert.throws(() => fitTaskContext(request, limits, 1, NaN), /cannot fit/, 'Invalid calibration retains the conservative fallback.');
});
