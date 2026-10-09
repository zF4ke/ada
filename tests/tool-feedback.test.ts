import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rejectedToolFeedback, withoutCorrectionGuidance } from '../apps/server/src/models/tool-feedback.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import { zenInput } from '../apps/server/src/models/zen.ts';

const attempt = (): ModelAttempt => ({ id: randomUUID(), model: 'fixture', status: 'failed', startedAt: new Date().toISOString(), text: '',
  usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' },
  continuation: { role: 'assistant', content: null, reasoning_details: [{ type: 'reasoning.encrypted', data: 'opaque' }],
    tool_calls: ['a', 'b'].map(id => ({ id, type: 'function', function: { name: 'unknown_tool', arguments: '{"path":17}' } })) } });

test('rejected native batch preserves arguments and opaque reasoning and answers every call', () => {
  const value = attempt(), feedback = rejectedToolFeedback(value, { kind: 'schema' });
  assert.deepEqual(feedback[0], value.continuation);
  assert.deepEqual(feedback.slice(1).map(message => message.tool_call_id), ['a', 'b']);
  assert.ok(feedback.slice(1).every(message => JSON.parse(message.content as string).error.code === 'invalid_tool'));
});

test('repeated corrections retain native error receipts while replacing only generated guidance', () => {
  const first = rejectedToolFeedback(attempt(), { kind: 'schema' }), second = rejectedToolFeedback(attempt(), { kind: 'unknown_tool' });
  const messages = [{ role: 'user' as const, content: 'Exact owner input' }, ...first, { role: 'system' as const, content: 'Correction' },
    { role: 'user' as const, content: '{"toolValidationFailure":{}}' }, ...second];
  assert.deepEqual(withoutCorrectionGuidance(messages, ['Correction']), [messages[0], ...first, ...second]);
});

test('malformed native identities cannot enter correction history', () => {
  const value = attempt();
  value.continuation = { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'invalid name', arguments: '{}' } }] };
  assert.deepEqual(rejectedToolFeedback(value, {}), []);
});

test('Responses correction preserves opaque native output and completes its pending call', () => {
  const value = attempt();
  const output = [{ id: 'reasoning', type: 'reasoning', encrypted_content: 'opaque', status: 'completed' },
    { id: 'item', type: 'function_call', call_id: 'call', name: 'unknown_tool', arguments: '{}', status: 'completed' }];
  value.continuation = { role: 'assistant', content: null, native: { connector: 'zen', model: value.model, output } };
  const feedback = rejectedToolFeedback(value, { kind: 'unknown_tool' });
  const input = zenInput({ model: value.model, messages: feedback });
  assert.deepEqual(input.slice(0, 2), output);
  assert.equal(input[2]?.call_id, 'call');
  assert.equal(input[2]?.type, 'function_call_output');
});
