import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fitTaskContext, planTaskContext } from '../apps/server/src/work/context-projection.ts';
import { historyTool } from '../apps/server/src/work/history.ts';
import { omittedTaskReceipt } from '../apps/server/src/work/history-projection.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';

for (const name of ['read_task_history', 'read_file', 'self_change_contract']) test(`context recovery preserves the fresh ${name} result instead of replacing it with an omission`, () => {
  const operationId = randomUUID(), text = 'Exact source and contract evidence. '.repeat(230).slice(0, 8000);
  const value = name === 'read_task_history' ? { kind: 'evidence', operationId, attemptId: randomUUID(), hash: 'a'.repeat(64), offset: 0, content: text, nextOffset: 8000 } :
    { operationId, outcome: 'succeeded', result: name === 'read_file' ? { path: 'source.ts', text } : { contract: text, sourceCommit: 'verified-source' } };
  const call: ChatMessage = { role: 'assistant', content: null, tool_calls: [{ id: 'fresh', type: 'function', function: { name, arguments: '{}' } }] };
  const result: ChatMessage = { role: 'tool', tool_call_id: 'fresh', content: JSON.stringify(value) };
  const request = { messages: [{ role: 'user' as const, content: 'Inspect the retained evidence before deciding what to do.' }, call, result], tools: [historyTool] };
  const before = JSON.stringify(request);
  const fitted = fitTaskContext(request, { contextLength: 32768 }, .25);
  assert.ok(fitted.messages[2] === result, 'A smaller optional budget must not erase a fresh bounded result.');
  assert.equal(JSON.stringify(request), before);
});

function evidenceGroups(count: number) {
  const operationId = randomUUID(), attemptId = randomUUID(), hash = 'a'.repeat(64);
  const messages: ChatMessage[] = [{ role: 'user', content: 'Read the complete retained observation.' }];
  for (let index = 0; index < count; index++) {
    const offset = index * 8000;
    messages.push({ role: 'assistant', content: null, reasoning_details: [{ type: 'reasoning.encrypted', data: `opaque-${index}` }],
      tool_calls: [{ id: `page-${index}`, type: 'function', function: { name: 'read_task_history', arguments: JSON.stringify({ operationId, offset, hash }) } }] },
    { role: 'tool', tool_call_id: `page-${index}`, content: JSON.stringify({ kind: 'evidence', operationId, attemptId, hash,
      offset, content: `Page ${index}. `.padEnd(8000, 'x'), nextOffset: offset + 8000 }) });
  }
  return { messages, tools: [historyTool] };
}

test('history pages are never mistaken for execution receipts', () => {
  const request = evidenceGroups(1), value = JSON.parse(request.messages[2]!.content as string);
  assert.equal(omittedTaskReceipt(value), undefined);
});

test('aging history pages preserves their exact recovery cursor without growing the working set indefinitely', () => {
  const request = evidenceGroups(30), original = JSON.stringify(request);
  const projected = fitTaskContext(request, { contextLength: 1048576 });
  const bodies = projected.messages.filter(message => message.role === 'tool').map(message => JSON.parse(String(message.content))).filter(value => value.kind === 'evidence');
  assert.ok(bodies.length >= 5 && bodies.length <= 8, 'A capable model keeps enough contiguous pages for a document comparison, within the bounded working set.');
  assert.ok(bodies.reduce((total, page) => total + Buffer.byteLength(page.content), 0) <= 64 * 1024);
  assert.ok(Buffer.byteLength(JSON.stringify(projected)) < Buffer.byteLength(original) / 2,
    `Most historical material is replaced by exact recovery references: ${Buffer.byteLength(JSON.stringify(projected))}/${Buffer.byteLength(original)} bytes.`);
  const firstRetained = 30 - bodies.length;
  assert.deepEqual(bodies.map(page => page.offset), Array.from({ length: bodies.length }, (_, index) => (firstRetained + index) * 8000));
  for (let index = 0; index < 30; index++) {
    assert.equal(projected.messages[index * 2 + 1], request.messages[index * 2 + 1]);
    if (index >= firstRetained) { assert.equal(projected.messages[index * 2 + 2], request.messages[index * 2 + 2]); continue; }
    const page = JSON.parse(request.messages[index * 2 + 2]!.content as string);
    const reference = JSON.parse(projected.messages[index * 2 + 2]!.content as string);
    assert.equal(reference.kind, 'evidence_reference');
    assert.equal(reference.nextOffset, page.nextOffset); assert.equal(reference.attemptId, page.attemptId);
    assert.deepEqual(reference.retrieval, { tool: 'read_task_history', operationId: page.operationId, offset: page.offset, hash: page.hash });
  }
  assert.equal(JSON.stringify(request), original);
});

test('known and unknown capacity recovery preserves the latest exact page across both smaller projections', () => {
  for (const limits of [{ contextLength: 32768 }, {}]) for (const fraction of [.5, .25]) {
    const request = evidenceGroups(6), projected = fitTaskContext(request, limits, fraction);
    assert.equal(projected.messages.at(-1), request.messages.at(-1));
    const older = JSON.parse(projected.messages[2]!.content as string);
    assert.equal(older.kind, 'evidence_reference'); assert.equal(older.retrieval.offset, 0);
  }
});

test('source-change authority remains exact after later evidence reads and optional budget reductions', () => {
  const request = evidenceGroups(4);
  request.messages[1]!.tool_calls![0]!.function.name = 'self_change_contract';
  request.messages[2]!.content = JSON.stringify({ operationId: randomUUID(), outcome: 'succeeded', result: { contract: 'Verified source authority. '.repeat(600) } });
  const projected = fitTaskContext(request, { contextLength: 32768 }, .25);
  assert.equal(projected.messages[2], request.messages[2]);
  assert.equal(projected.messages.at(-1), request.messages.at(-1));
});

test('fresh bounded parallel results survive together and real capacity pressure requests a handoff', () => {
  const request = evidenceGroups(1);
  request.messages[1]!.tool_calls!.push({ id: 'second', type: 'function', function: { name: 'read_file', arguments: '{"path":"second.txt"}' } });
  request.messages.push({ role: 'tool', tool_call_id: 'second', content: JSON.stringify({ operationId: randomUUID(), outcome: 'succeeded', result: { text: 'Second exact file. '.repeat(400) } }) });
  const projected = fitTaskContext(request, { contextLength: 32768 }, .25);
  assert.equal(projected.messages[2], request.messages[2]); assert.equal(projected.messages[3], request.messages[3]);
  assert.deepEqual(planTaskContext(request, { contextLength: 8192 }, { allowCompaction: true, optionalFraction: .25 }), { compact: true });
  assert.throws(() => fitTaskContext(request, { contextLength: 8192 }, .25), /fresh tool results/);
});

test('fresh failure diagnostics remain readable during a smaller context retry', () => {
  const request = evidenceGroups(1);
  request.messages[1]!.tool_calls![0]!.function.name = 'run_shell';
  request.messages[2]!.content = JSON.stringify({ operationId: randomUUID(), outcome: 'failed', result: { exitCode: 1, stderr: 'Exact compiler diagnostic. '.repeat(300) } });
  assert.equal(fitTaskContext(request, { contextLength: 32768 }, .25).messages[2], request.messages[2]);
});

test('native Zen call groups keep fresh evidence and age history without rewriting provider continuations', () => {
  const request = evidenceGroups(12);
  for (const message of request.messages) {
    if (message.role !== 'assistant') continue;
    const calls = message.tool_calls!;
    message.native = { connector: 'zen', model: 'fixture', output: [
      { type: 'reasoning', id: 'opaque-reasoning', encrypted_content: 'retain-exactly' },
      ...calls.map(call => ({ type: 'function_call', id: `native-${call.id}`, call_id: call.id, name: call.function.name, arguments: call.function.arguments }))] };
    delete message.tool_calls;
  }
  const original = JSON.stringify(request), projected = fitTaskContext(request, { contextLength: 32768 }, .25);
  assert.equal(projected.messages.at(-1), request.messages.at(-1));
  assert.equal(JSON.parse(projected.messages[2]!.content as string).kind, 'evidence_reference');
  for (const [index, message] of request.messages.entries()) if (message.role === 'assistant') assert.equal(projected.messages[index], message);
  assert.deepEqual(planTaskContext(request, { contextLength: 1048576 }, { allowCompaction: true, preferredInputTokens: 1024 }), { compact: true });
  assert.equal(JSON.stringify(request), original);
});
