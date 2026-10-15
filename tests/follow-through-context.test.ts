import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitFollowThroughContext, shrinkFollowThroughContext } from '../apps/server/src/conversation/follow-through-context.ts';
import type { FollowThroughJob } from '../apps/server/src/conversation/store.ts';

function request(model = 'fixture'): FollowThroughJob['request'] {
  const messages: FollowThroughJob['request']['messages'] = [{ role: 'system', content: 'Preserve the original owner request.' },
    { role: 'user', content: JSON.stringify({ originalQuestion: 'Explain the failed operation precisely.', task: { id: 'task', sourceCommandId: 'source' },
      history: Array.from({ length: 12 }, (_, sequence) => ({ commandId: `source-${sequence}`, sequence, content: 'Earlier context '.repeat(100) })) }) }];
  for (let index = 0; index < 5; index++) messages.push({ role: 'assistant', content: null,
    tool_calls: [{ id: `call-${index}`, type: 'function', function: { name: 'inspect_task_progress', arguments: '{"taskId":"task"}' } }] },
  { role: 'tool', tool_call_id: `call-${index}`, content: JSON.stringify({ result: 'Exact retained evidence '.repeat(250) }) });
  return { id: 'request', model, messages, tools: [] };
}

test('follow-through projects older evidence while keeping the question, instructions and latest read exact', () => {
  const original = request(), fitted = fitFollowThroughContext(original, 12000, 2048);
  assert.ok(JSON.stringify(fitted.messages).length < JSON.stringify(original.messages).length);
  assert.deepEqual(fitted.messages[0], original.messages[0]);
  assert.deepEqual(fitted.messages.slice(-2), original.messages.slice(-2));
  const payload = JSON.parse(fitted.messages[1]!.content as string);
  assert.equal(payload.originalQuestion, 'Explain the failed operation precisely.'); assert.ok(Array.isArray(payload.history));
  assert.ok(payload.contextOmissions.length);
  for (const message of fitted.messages) if (message.role === 'assistant') for (const call of message.tool_calls ?? []) {
    assert.ok(fitted.messages.some(receipt => receipt.tool_call_id === call.id));
  }
});

test('Codex keeps its native working thread instead of premature preferred-size projection', () => {
  const original = request('codex/gpt-6.1-sol'); assert.equal(fitFollowThroughContext(original, 12000, 2048), original);
});

test('a context rejection can shrink optional follow-through evidence without changing the current result', () => {
  const original = request(), fitted = shrinkFollowThroughContext(original, 20000, 2048);
  assert.ok(fitted); assert.deepEqual(fitted.messages.slice(-2), original.messages.slice(-2));
  assert.equal(JSON.parse(fitted.messages[1]!.content as string).originalQuestion, JSON.parse(original.messages[1]!.content as string).originalQuestion);
});
