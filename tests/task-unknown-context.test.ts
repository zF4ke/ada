import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitTaskContext } from '../apps/server/src/work/context-projection.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';

const messages: ChatMessage[] = [
  { role: 'user', content: 'Preserve the exact owner goal.' },
  { role: 'assistant', content: null, tool_calls: [
    { id: 'large-call', type: 'function', function: { name: 'read_file', arguments: '{"path":"large.txt"}' } },
    { id: 'small-call', type: 'function', function: { name: 'read_file', arguments: '{"path":"small.txt"}' } },
  ] },
  { role: 'tool', tool_call_id: 'large-call', content: JSON.stringify({ operationId: 'large-operation', outcome: 'succeeded', result: { text: 'x'.repeat(90000) } }) },
  { role: 'tool', tool_call_id: 'small-call', content: JSON.stringify({ operationId: 'small-operation', outcome: 'succeeded', result: { text: 'y'.repeat(8000) } }) },
  { role: 'assistant', content: null, tool_calls: [{ id: 'latest-call', type: 'function', function: { name: 'read_file', arguments: '{"path":"latest.txt"}' } }] },
  { role: 'tool', tool_call_id: 'latest-call', content: JSON.stringify({ operationId: 'latest-operation', outcome: 'succeeded', result: { text: 'Fresh evidence.' } }) },
];
const request = { model: 'openrouter/free', messages, tools: [], toolChoice: 'required' as const };

test('unknown context leaves the initial native request unchanged without an invented capacity or output cap', () => {
  assert.equal(fitTaskContext(request, {}), request);
  assert.equal(fitTaskContext(request, undefined), request);
  assert.equal('generation' in request, false);
});

test('explicit input-limit recovery reduces optional receipts progressively when context capacity is unknown', () => {
  const half = fitTaskContext(request, {}, 0.5);
  const quarter = fitTaskContext(request, {}, 0.25);
  assert.ok(JSON.stringify(half).length < JSON.stringify(request).length);
  assert.ok(JSON.stringify(quarter).length < JSON.stringify(half).length);
  for (const projected of [half, quarter]) {
    assert.equal(projected.messages[0], messages[0]);
    assert.equal(projected.messages[1], messages[1]);
    assert.equal(projected.tools, request.tools);
    assert.equal(projected.toolChoice, 'required');
    assert.equal('generation' in projected, false);
    assert.deepEqual(projected.messages.filter(message => message.role === 'tool').map(message => message.tool_call_id), ['large-call', 'small-call', 'latest-call']);
    assert.equal(projected.messages.at(-1), messages.at(-1));
    const receipt = JSON.parse(projected.messages[2]!.content as string);
    assert.equal(receipt.operationId, 'large-operation');
    assert.equal(receipt.resultOmitted, true);
    assert.deepEqual(receipt.retrieval, { tool: 'read_task_history', operationId: 'large-operation', offset: 0 });
  }
  assert.equal(JSON.parse(half.messages[3]!.content as string).result.text.length, 8000);
  assert.equal(JSON.parse(quarter.messages[3]!.content as string).resultOmitted, true);
  assert.equal(JSON.parse(request.messages[2]!.content as string).result.text.length, 90000, 'Retained evidence must not be mutated.');
});
