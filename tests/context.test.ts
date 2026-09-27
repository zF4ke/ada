import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contextHandoff, contextPressure } from '../apps/server/src/work/context.ts';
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
