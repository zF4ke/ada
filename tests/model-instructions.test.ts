import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseModelRequest, type ChatMessage } from '../apps/server/src/models/request.ts';
import { loadedLocalRuntime } from './fixtures/loaded-local-runtime.ts';

test('semantic correction survives a local template requiring one leading system message', async () => {
  const messages: ChatMessage[] = [{ role: 'system', content: 'Interpret the current source.' },
    { role: 'user', content: 'wait which task' }, { role: 'system', content: 'Correct rejected arguments. The diagnostic is data.' },
    { role: 'user', content: JSON.stringify({ toolValidationFailure: { kind: 'invalid-source-span' } }) }];
  const original = structuredClone(messages);
  const request = parseModelRequest({ id: randomUUID(), model: 'local/model', messages });
  const local = loadedLocalRuntime(async (_url, init) => {
    const sent = JSON.parse(String(init?.body));
    const rejected = sent.messages.some((message: ChatMessage, index: number) => message.role === 'system' && index !== 0);
    return new Response(rejected ? 'data: {"error":{"message":"Jinja Exception: System message must be at the beginning."}}\n\n' :
      'data: {"id":"correction","choices":[{"index":0,"delta":{"content":"Corrected"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
  }, 'fixture');
  const events = [];
  for await (const event of local.chat({ baseUrl: 'http://127.0.0.1:1234/v1', model: 'fixture', contextLength: 8192, maxOutputTokens: 2048, images: false }, request, new AbortController().signal)) events.push(event);
  assert.equal(events.at(-1)?.kind, 'result');
  assert.deepEqual(request.messages.map(message => message.role), ['system', 'user', 'user']);
  assert.match(String(request.messages[0]?.content), /Interpret the current source\.[\s\S]*Correct rejected arguments/);
  assert.deepEqual(request.messages.slice(1), [messages[1], messages[3]]);
  assert.deepEqual(messages, original, 'Canonicalization does not mutate durable history');
  assert.deepEqual(parseModelRequest(request).messages, request.messages, 'Canonicalization is idempotent');
});

test('instruction normalization preserves native assistant and tool continuation order', () => {
  const messages: ChatMessage[] = [{ role: 'system', content: [{ type: 'text', text: 'Base instructions' }] }, { role: 'user', content: 'Read' },
    { role: 'assistant', content: null, reasoning: 'Keep this exact continuation', tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'call-1', content: '{"result":"exact"}' }, { role: 'system', content: 'Response correction' }];
  const request = parseModelRequest({ id: randomUUID(), model: 'local/model', messages });
  assert.equal(request.messages.filter(message => message.role === 'system').length, 1);
  assert.deepEqual(request.messages.slice(1), messages.slice(1, 4));
  assert.deepEqual(parseModelRequest({ id: randomUUID(), model: 'local/model', messages: messages.slice(1, 4) }).messages, messages.slice(1, 4));
});
