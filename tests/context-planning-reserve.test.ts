import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitTaskContext, planTaskContext } from '../apps/server/src/work/context-projection.ts';
import { contextPressure } from '../apps/server/src/work/context.ts';
import { conversationUsage } from '../apps/server/src/conversation/usage.ts';
import { modelOutputReserve } from '../apps/server/src/models/context-limits.ts';
import type { ToolSchema } from '../apps/server/src/models/request.ts';

const muse = { contextLength: 1048576, maxOutputTokens: 943718 };
const tools: ToolSchema[] = [{ type: 'function', function: { name: 'inspect_knowledge', description: 'Schema description. '.repeat(2400),
  parameters: { type: 'object', properties: { recordId: { type: 'string' } }, required: ['recordId'] } } }];
const request = { messages: [{ role: 'user' as const, content: 'Keep the exact goal.' },
  { role: 'assistant' as const, content: 'fixture '.repeat(20000), reasoning: 'Preserve native continuation.' }], tools };

test('Muse advertised output capacity does not force compaction or truncate ordinary native history', () => {
  assert.equal(fitTaskContext(request, muse), request);
  assert.equal(contextPressure(request, muse.contextLength, [], modelOutputReserve(muse)), false);
  assert.equal('generation' in request, false, 'Planning must not insert an output cap into the native request.');
});

test('remote context usage reports planning headroom without reserving the published output maximum', () => {
  const state = conversationUsage('meta/muse-spark-1.3-contributor', muse);
  assert.equal(state.outputReserve, 2048);
  assert.equal(state.inputBudget, 786432);
});

test('an explicit local output allowance remains part of the input budget', () => {
  const small = { messages: [{ role: 'user' as const, content: 'x'.repeat(22000) }], tools: [] };
  const capability = { contextLength: 32768, maxOutputTokens: 24576 };
  assert.equal(fitTaskContext(small, capability), small);
  const local = { ...capability, outputReserveTokens: 24576 };
  assert.equal(modelOutputReserve(local), 24576);
  assert.throws(() => fitTaskContext(small, local), /cannot fit/);
  assert.equal(conversationUsage('local/model', local).inputBudget, 7168);
  assert.throws(() => fitTaskContext({ ...small, generation: { maxOutputTokens: 24576 } }, capability), /cannot fit/);
});

test('context usage honors an actual request cap without applying that cap to another model', () => {
  const latest = { commandId: 'source', active: true, request: { id: 'request', model: 'fixture', messages: [], tools: [],
    generation: { maxOutputTokens: 8192 } } };
  assert.equal(conversationUsage('fixture', { contextLength: 16384, maxOutputTokens: 16384 }, latest).outputReserve, 8192);
  assert.equal(conversationUsage('other', {}, latest).outputReserve, 2048);
  assert.equal(modelOutputReserve({ outputReserveTokens: 4096 }, 8192), 8192);
});

test('planning still compacts genuinely oversized requests and leaves unknown capacity unknown', () => {
  const large = { messages: [{ role: 'user' as const, content: 'x'.repeat(2 * muse.contextLength) }], tools: [] };
  assert.equal(contextPressure(large, muse.contextLength, [], modelOutputReserve(muse)), true);
  assert.throws(() => fitTaskContext(large, muse), /cannot fit/);
  const unknown = conversationUsage('router', { maxOutputTokens: muse.maxOutputTokens });
  assert.equal(unknown.contextTokens, null); assert.equal(unknown.inputBudget, null);
  for (const invalid of [NaN, Infinity, -1, 0]) assert.throws(() => modelOutputReserve({ outputReserveTokens: invalid }), /Invalid/);
});

test('oversized optional retrieval does not hide native task tools behind compaction', () => {
  const large = { ...request, messages: [...request.messages, { role: 'user' as const, content: JSON.stringify({ clock: { now: 'fixture' },
    originalRequest: { text: 'Keep the exact goal.' }, knowledge: { records: [{ recordId: 'source', revisionId: 'revision', text: 'x'.repeat(2 * muse.contextLength) }] } }) }] };
  assert.equal(contextPressure(large, muse.contextLength, [], modelOutputReserve(muse)), true);
  const plan = planTaskContext(large, muse, { allowCompaction: true, preferredInputTokens: 32768 });
  assert.equal(plan.compact, false);
  if (plan.compact) throw new Error('Optional retrieval must not force a handoff.');
  assert.equal(plan.request.tools, tools); assert.equal(plan.request.messages[1], request.messages[1]);
  assert.ok(!JSON.stringify(plan.request).includes('x'.repeat(100000)));
  assert.deepEqual(JSON.parse(plan.request.messages.at(-1)!.content as string).originalRequest, { text: 'Keep the exact goal.' });
});

test('mandatory history pressure asks for a handoff, while an oversized initial goal keeps its actionable block', () => {
  const large = { messages: [{ role: 'user' as const, content: 'x'.repeat(100000) }], tools: [] };
  assert.deepEqual(planTaskContext(large, { contextLength: 32768 }, { allowCompaction: true }), { compact: true });
  assert.throws(() => planTaskContext(large, { contextLength: 32768 }, { allowCompaction: false }), /cannot fit/);
});
