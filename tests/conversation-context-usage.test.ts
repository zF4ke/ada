import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conversationUsage, type ContextRequest } from '../apps/server/src/conversation/usage.ts';
import { conversationInputTokens } from '../apps/server/src/models/context-budget.ts';

const latest = (): ContextRequest => ({ commandId: 'owner-source', active: true, request: { id: 'exact-request', model: 'local/model',
  messages: [{ role: 'system', content: 'Instructions' }, { role: 'user', content: JSON.stringify({ currentSource: { content: 'Private source' },
    history: { items: [{ content: 'Private history' }] }, followUps: { items: [] }, contextOmissions: [{ field: 'knowledge' }] }) }], tools: [] } });

test('context usage separates provider counts from conservative estimates and never exposes retained text', () => {
  const request = latest();
  const state = conversationUsage('local/model', { contextLength: 51200, maxOutputTokens: 4096, outputReserveTokens: 4096 }, request);
  assert.equal(state.inputBudget, conversationInputTokens(51200, 4096));
  assert.equal(state.request?.historySources, 1); assert.equal(state.request?.omitted, true);
  assert.equal(state.request?.counting, 'estimated');
  assert.equal(JSON.stringify(state).includes('Private'), false);
  request.attempt = { id: 'exact-request', model: 'local/model', status: 'complete', text: '', startedAt: new Date().toISOString(),
    usage: { inputTokens: 900, outputTokens: 100, cost: 0, accounting: 'observed' } };
  assert.equal(conversationUsage('local/model', {}, request).request?.counting, 'estimated', 'Cumulative provider counters must not pretend to count this request');
  request.attempt.usage.inputScope = 'request';
  assert.equal(conversationUsage('local/model', {}, request).request?.inputTokens, 900);
  assert.equal(conversationUsage('local/model', {}, request).request?.counting, 'reported');
  request.attempt.id = 'another-request';
  assert.equal(conversationUsage('local/model', {}, request).request?.counting, 'estimated');
});

test('changing models clears prior usage and unknown context is explicit', () => {
  const state = conversationUsage('other/model', {}, latest());
  assert.equal(state.request, null); assert.equal(state.contextTokens, null); assert.equal(state.inputBudget, null);
  assert.equal(state.outputReserve, 2048);
});
