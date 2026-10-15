import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fitTaskContext } from '../apps/server/src/work/context-projection.ts';
import { projectTaskHistory } from '../apps/server/src/work/history-projection.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';

const historyTool = { type: 'function' as const, function: { name: 'read_task_history', description: 'Read retained evidence.', parameters: {} } };
function group(messages: ChatMessage[], name: string, result: unknown) {
  const id = randomUUID();
  messages.push({ role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: '{}' } }] },
    { role: 'tool', tool_call_id: id, content: JSON.stringify(result) });
  return id;
}
const evidence = (operationId: string, text = 'Process failed to launch: release/Ada/Ada.exe is missing. '.repeat(45)) => ({
  kind: 'evidence', operationId, attemptId: randomUUID(), hash: 'a'.repeat(64), offset: 0, content: text, nextOffset: null,
});
function resultFor(messages: ChatMessage[], call: string) { return JSON.parse(messages.find(message => message.tool_call_id === call)!.content as string); }

test('recovered blocker survives source inspection, irrelevant review and context reconstruction', () => {
  const messages: ChatMessage[] = [{ role: 'system', content: 'Selected instructions. '.repeat(500) }, { role: 'user', content: 'Fix the expand control and verify it.' }];
  const recovery = group(messages, 'read_task_history', evidence(randomUUID()));
  group(messages, 'run_shell', { operationId: randomUUID(), outcome: 'succeeded', result: { stdout: 'Relevant launch source. '.repeat(900), exitCode: 0 } });
  group(messages, 'inspect_knowledge', { kind: 'asset', recordId: randomUUID(), name: 'Other task screenshot' });
  group(messages, 'select_knowledge', { records: [], ready: true });
  for (let index = 0; index < 10; index++) group(messages, index % 2 ? 'inspect_task_coordination' : 'runtime_state', { state: 'unchanged' });
  messages.push({ role: 'user', content: JSON.stringify({ clock: { now: 'fixture' }, knowledge: {}, originalRequest: { text: 'Fix the expand control and verify it.' } }) });
  const request = { messages, tools: [historyTool] }, original = JSON.stringify(request);
  const projected = fitTaskContext(request, { contextLength: 32768, maxOutputTokens: 2048 }, 1, undefined, 4000);
  assert.equal(resultFor(projected.messages, recovery).content, resultFor(messages, recovery).content,
    'The recovered blocker remains usable after unrelated calls.');
  const reconstructed = fitTaskContext(structuredClone(projected), { contextLength: 32768, maxOutputTokens: 2048 }, 1, undefined, 4000);
  assert.equal(resultFor(reconstructed.messages, recovery).kind, 'evidence');
  assert.equal(JSON.stringify(request), original, 'Canonical request is unchanged.');
});

test('recovered working evidence is bounded and expires after useful work', () => {
  const messages: ChatMessage[] = [{ role: 'user', content: 'Inspect failures.' }];
  const calls: string[] = [];
  for (let index = 0; index < 12; index++) calls.push(group(messages, 'read_task_history', evidence(randomUUID(), `Failure ${index}: ` + 'x'.repeat(7000))));
  group(messages, 'run_shell', { operationId: randomUUID(), outcome: 'succeeded', result: { stdout: 'New source.', exitCode: 0 } });
  const projected = fitTaskContext({ messages, tools: [historyTool] }, { contextLength: 65536, maxOutputTokens: 2048 }, 1, undefined, 4000);
  const bodies = calls.map(call => resultFor(projected.messages, call)).filter(value => typeof value.content === 'string');
  assert.ok(bodies.length > 0 && bodies.length <= 4);
  assert.ok(bodies.reduce((sum, value) => sum + Buffer.byteLength(value.content), 0) <= 16384);
  const expired = structuredClone(projected.messages);
  for (let index = 0; index < 12; index++) group(expired, 'run_shell', { operationId: randomUUID(), outcome: 'succeeded', result: { stdout: 'Next successful action.', exitCode: 0 } });
  const aged = projectTaskHistory({ messages: expired, tools: [historyTool] });
  assert.ok(calls.every(call => resultFor(aged.messages, call).kind === 'evidence_reference'));
});

test('repeated reads of the same evidence retain one recent exact body', () => {
  const messages: ChatMessage[] = [{ role: 'user', content: 'Resolve the launch error.' }];
  const operationId = randomUUID(), recovered = evidence(operationId), calls: string[] = [];
  for (let index = 0; index < 6; index++) calls.push(group(messages, 'read_task_history', recovered));
  group(messages, 'run_shell', { operationId: randomUUID(), outcome: 'succeeded', result: { stdout: 'Inspect executable choice.', exitCode: 0 } });
  const projected = fitTaskContext({ messages, tools: [historyTool] }, { contextLength: 32768, maxOutputTokens: 2048 }, 1, undefined, 1000);
  const bodies = calls.map(call => resultFor(projected.messages, call)).filter(value => value.kind === 'evidence');
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].content, recovered.content);
});

test('omitted failed tools retain a bounded diagnostic and exact recovery identity', () => {
  const messages: ChatMessage[] = [{ role: 'user', content: 'Fix the test launch.' }];
  const operationId = randomUUID();
  const failed = group(messages, 'exec_command', { operationId, outcome: 'failed', result: { exitCode: 1, stderr: 'Executable is missing. ' + 'stack '.repeat(2000), stdout: '' } });
  group(messages, 'run_shell', { operationId: randomUUID(), outcome: 'succeeded', result: { stdout: 'Current package scripts.', exitCode: 0 } });
  const projected = fitTaskContext({ messages, tools: [historyTool] }, { contextLength: 32768, maxOutputTokens: 2048 }, 1, undefined, 500);
  const value = resultFor(projected.messages, failed);
  assert.equal(value.resultOmitted, true);
  assert.match(value.result.stderr, /^Executable is missing/);
  assert.ok(value.result.stderr.length <= 768);
  assert.equal(value.retrieval.operationId, operationId);
});
