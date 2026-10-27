import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitTaskContext } from '../apps/server/src/work/context-projection.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';

const tools = [{ type: 'function' as const, function: { name: 'read_task_history', description: 'Retrieve retained original evidence.', parameters: {} } }];

test('a capable model keeps a contiguous recovered document across context-only turns', () => {
  const messages: ChatMessage[] = [{ role: 'user', content: 'Compare all original rows.' }];
  for (let page = 0; page < 5; page++) messages.push(
    { role: 'assistant', content: null, tool_calls: [{ id: `page-${page}`, type: 'function', function: { name: 'read_task_history', arguments: JSON.stringify({ operationId: 'original', offset: page * 8000 }) } }] },
    { role: 'tool', tool_call_id: `page-${page}`, content: JSON.stringify({ kind: 'evidence', operationId: 'original', attemptId: 'attempt', hash: 'a'.repeat(64), offset: page * 8000, content: String(page).repeat(8000), nextOffset: page < 4 ? (page + 1) * 8000 : null }) });
  const request = { messages, tools }, large = fitTaskContext(request, { contextLength: 393216, maxOutputTokens: 32768 });
  assert.equal(large.messages.filter(message => message.role === 'tool' && JSON.parse(String(message.content)).kind === 'evidence').length, 5, 'Earlier pages remain visible for the full comparison.');
  const small = fitTaskContext(request, { contextLength: 16384, maxOutputTokens: 2048 });
  assert.ok(small.messages.filter(message => message.role === 'tool' && JSON.parse(String(message.content)).kind === 'evidence').length < 5);
  assert.equal(JSON.parse(String(small.messages.at(-1)!.content)).offset, 32000, 'The latest recovery read stays exact.');
});
function history(count: number, textBytes = 6000) {
  const messages: ChatMessage[] = [{ role: 'user', content: 'Keep the exact goal and owner constraints.' }];
  for (let index = 0; index < count; index++) {
    messages.push({ role: 'assistant', content: null,
      reasoning_details: [{ type: 'reasoning.encrypted', data: `opaque-${index}` }],
      tool_calls: [{ id: `call-${index}`, type: 'function', function: { name: 'run_shell', arguments: JSON.stringify({ command: `read-${index}` }) } }] },
    { role: 'tool', tool_call_id: `call-${index}`, content: JSON.stringify({ operationId: `operation-${index}`, outcome: 'succeeded',
      result: { exitCode: 0, stdout: 'x'.repeat(textBytes), stderr: '' } }) });
  }
  return { messages, tools };
}

test('repeated small successful reads stop replaying older bodies even when the model has a large context', () => {
  const request = history(40), original = JSON.stringify(request);
  const projected = fitTaskContext(request, { contextLength: 1048576 });
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) < Buffer.byteLength(original) / 2);
  assert.equal(JSON.stringify(request), original, 'The stored history remains complete.');
  assert.equal(projected.messages[0], request.messages[0]);
  for (let index = 0; index < 40; index++) {
    assert.equal(projected.messages[index * 2 + 1], request.messages[index * 2 + 1], 'Native calls and opaque reasoning remain exact.');
    const message = projected.messages[index * 2 + 2]!;
    assert.equal(message.tool_call_id, `call-${index}`);
    const receipt = JSON.parse(message.content as string);
    assert.equal(receipt.operationId, `operation-${index}`);
    if (receipt.resultOmitted) assert.deepEqual(receipt.retrieval, { tool: 'read_task_history', operationId: `operation-${index}`, offset: 0 });
  }
  assert.equal(projected.messages.at(-1), request.messages.at(-1));
  assert.equal(projected.messages.at(-3), request.messages.at(-3));
  assert.equal(projected.tools, tools);
  assert.equal('generation' in projected, false);
});

test('unknown capacity gets the same aged evidence projection without assigning a model limit', () => {
  const request = history(40);
  assert.ok(JSON.stringify(fitTaskContext(request, {})).length < JSON.stringify(request).length / 2);
  assert.equal(fitTaskContext(history(2), {}).messages.length, 5);
});

test('recent groups, failed results, missing provenance and self-change authority stay exact', () => {
  const request = history(40);
  const failed = request.messages[2]!;
  failed.content = JSON.stringify({ operationId: 'failed-operation', outcome: 'failed', result: { error: 'Do not repeat this failed action.', text: 'x'.repeat(6000) } });
  const unknown = request.messages[4]!;
  unknown.content = JSON.stringify({ result: { text: 'Original without a durable operation ID.' } });
  request.messages[5]!.tool_calls![0]!.function.name = 'self_change_contract';
  const contract = request.messages[6]!;
  const pending = request.messages[8]!;
  pending.content = JSON.stringify({ operationId: 'pending-operation', outcome: 'pending', result: { text: 'Keep the unresolved action visible.' } });
  const projected = fitTaskContext(request, { contextLength: 1048576 });
  for (const message of [failed, unknown, contract, pending, ...request.messages.slice(-4)]) assert.ok(projected.messages.includes(message));
  const withoutRetrieval = { ...request, tools: [] };
  assert.equal(fitTaskContext(withoutRetrieval, { contextLength: 1048576 }), withoutRetrieval);
  const short = history(4, 1000);
  assert.equal(fitTaskContext(short, {}), short, 'Small histories do not churn omission markers.');
});

test('the recent history working set yields to a smaller actual model input budget', () => {
  const request = history(40);
  const projected = fitTaskContext(request, { contextLength: 32768 });
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) <= 49152);
  assert.equal(projected.messages[0], request.messages[0]);
  assert.ok(projected.messages.filter(message => message.role === 'assistant').every(message => request.messages.includes(message)));
});

for (const state of ['running', 'uncertain']) test(`an aged ${state} shell retains its exact control handle while terminal receipts can be pruned`, () => {
  const request = history(40);
  request.messages[1]!.tool_calls![0]!.function.name = 'exec_command';
  const live = request.messages[2]!;
  const session = { id: 'owned-session', state };
  live.content = JSON.stringify({ operationId: 'live-operation', outcome: 'succeeded', result: { session, released: false, hasMoreOutput: true, stdout: 'live output'.repeat(600) } });
  const projected = fitTaskContext(request, { contextLength: 1048576 });
  assert.equal(projected.messages[2], live);
  assert.deepEqual(JSON.parse(projected.messages[2]!.content as string).result.session, session);
  assert.equal(JSON.parse(projected.messages[4]!.content as string).resultOmitted, true);
  const large = { ...request, messages: request.messages.map(message => message === live ? { ...live,
    content: JSON.stringify({ operationId: 'live-operation', outcome: 'succeeded', result: { session, released: false, hasMoreOutput: true, stdout: 'x'.repeat(100000) } }) } : message) };
  const smaller = fitTaskContext(large, { contextLength: 32768 });
  const receipt = JSON.parse(smaller.messages[2]!.content as string);
  assert.equal(receipt.resultOmitted, true);
  assert.deepEqual(receipt.result.session, session);
  assert.equal(receipt.result.released, false);
  assert.equal(receipt.result.hasMoreOutput, true);
});

test('projecting a large pending JavaScript receipt keeps both exact session and cell control identities', () => {
  const request = history(40), session = { id: 'owned-javascript-session', state: 'running' }, cell = { id: 'pending-cell', state: 'running' };
  request.messages[1]!.tool_calls![0]!.function.name = 'javascript';
  request.messages[2]!.content = JSON.stringify({ operationId: 'javascript-operation', outcome: 'succeeded', result: {
    session, cell, released: false, items: [{ kind: 'stdout', text: 'x'.repeat(100000) }] } });
  const projected = fitTaskContext(request, { contextLength: 32768 });
  const receipt = JSON.parse(projected.messages[2]!.content as string);
  assert.equal(receipt.resultOmitted, true); assert.deepEqual(receipt.result.session, session); assert.deepEqual(receipt.result.cell, cell);
  assert.deepEqual(receipt.retrieval, { tool: 'read_task_history', operationId: 'javascript-operation', offset: 0 });
});
