import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import type { ChatMessage, ToolSchema } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { JavaScriptResult } from '../apps/server/src/work/javascript/index.ts';

type Invocation = { id: string; model: string; messages: ChatMessage[]; tools?: ToolSchema[] };
function response(request: Invocation, name: string, args: Record<string, unknown>): ModelAttempt {
  const id = randomUUID();
  return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
    usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [{ id, name, arguments: args }],
    continuation: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name, arguments: JSON.stringify(args) } }] } };
}
function receipt(request: Invocation) {
  return JSON.parse(String(request.messages.filter(message => message.role === 'tool').at(-1)?.content)) as
    { operationId: string; outcome: string; result: JavaScriptResult; kind?: string; content?: string };
}
async function fixture(reply: (request: Invocation) => Promise<ModelAttempt>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada JavaScript coordinator '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const attempts = new Map<string, ModelAttempt>(), faults: unknown[] = [];
  const models = { async invoke(raw: unknown) { const request = raw as Invocation, result = await reply(request); attempts.set(request.id, result); return result; },
    async attempt(id: string) { return attempts.get(id); }, cancel() {}, async contextWindow() { return 128_000; } };
  const processes = new WindowsProcess(resolve('dist/server/AdaJob.exe'));
  const tools = new LocalTools(directory, processes), coordinator = new WorkCoordinator(persistence, models, tools, 1);
  coordinator.on('fault', error => faults.push(error)); await coordinator.initialize();
  const taskId = randomUUID();
  return { directory, persistence, tools, coordinator, faults, processes, taskId,
    start: () => coordinator.command({ commandId: randomUUID(), taskId, kind: 'start', goal: 'Use persistent JavaScript, retain exact results and finish verified work.', model: 'fixture' }),
    async close() {
      await coordinator.close(); await persistence.close();
      assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada JavaScript coordinator '));
      await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } };
}
async function until(predicate: () => Promise<boolean>) {
  const start = Date.now();
  while (!await predicate()) { if (Date.now() - start > 10_000) throw new Error('JavaScript coordinator fixture timed out.'); await delay(10); }
}

test('a coordinator discovers JavaScript, yields, polls, uses ordinary files while idle and retrieves exact evidence after compaction', { timeout: 20_000 }, async () => {
  let phase = 0, sessionId = '', cellId = '', firstOperation = '', fileOperation = '', secondOperation = '';
  const f = await fixture(async request => {
    phase++;
    if (phase === 1) {
      assert.ok(!request.tools?.some(tool => tool.function.name === 'javascript'));
      return response(request, 'discover_tools', { families: ['javascript'] });
    }
    if (phase === 2) {
      assert.ok(request.tools?.some(tool => tool.function.name === 'javascript'));
      return response(request, 'javascript', { code: 'let retainedNumber=40; await new Promise(resolve=>setTimeout(resolve,150)); console.log("exact retained JS evidence"); retainedNumber', yield_time_ms: 0 });
    }
    if (phase === 3) {
      const previous = receipt(request); firstOperation = previous.operationId;
      assert.equal(previous.result.cell?.state, 'running'); sessionId = previous.result.session.id; cellId = previous.result.cell.id;
      return response(request, 'javascript_poll', { session_id: sessionId, cell_id: cellId, yield_time_ms: 10_000 });
    }
    if (phase === 4) {
      assert.equal(receipt(request).result.cell?.state, 'completed');
      return response(request, 'write_file', { path: 'between.txt', text: 'An ordinary tool works while JavaScript is idle.', expectedHash: null });
    }
    if (phase === 5) {
      const previous = receipt(request); assert.equal(previous.outcome, 'succeeded'); fileOperation = previous.operationId;
      return response(request, 'javascript', { code: 'retainedNumber += 2; retainedNumber', session_id: sessionId });
    }
    if (phase === 6) {
      const previous = receipt(request); secondOperation = previous.operationId;
      assert.equal(previous.result.items.find(item => item.kind === 'result')?.text, '42');
      return response(request, 'compact_task_context', { note: 'Persistent state reached 42. Original JavaScript output remains retained.', nextSteps: ['Read the exact original JavaScript evidence.'], references: [firstOperation] });
    }
    if (phase === 7) return response(request, 'read_task_history', { operationId: firstOperation });
    const recovered = receipt(request);
    assert.equal(recovered.kind, 'evidence'); assert.ok(recovered.content?.includes('exact retained JS evidence'));
    assert.ok(recovered.content?.includes('"state":"completed"'), 'The original yielded receipt was settled with the exact completed result.');
    return response(request, 'finish_task', { summary: 'Verified JavaScript persistence, file access and recovered evidence.', outcome: 'completed', files: [], evidence: [firstOperation, fileOperation, secondOperation] });
  });
  try {
    await f.start(); await until(async () => (await f.persistence.work('task', f.taskId))?.status === 'completed' && f.tools.javascriptTaskIds().length === 0);
    assert.equal(phase, 8); assert.deepEqual(f.faults, []); assert.equal(await f.processes.probeReleased(sessionId), true);
    assert.match(await readFile(join(f.directory, 'workspaces', f.taskId, 'between.txt'), 'utf8'), /ordinary tool/);
    assert.ok((await f.persistence.work('attempts', f.taskId)).every(attempt => attempt.released));
  } finally { await f.close(); }
});

for (const action of ['stop', 'close'] as const) test(`coordinator ${action} cancels a yielded JavaScript worker and its descendants`, { timeout: 20_000 }, async () => {
  let phase = 0, sessionId = '';
  const f = await fixture(async request => {
    if (++phase === 1) return response(request, 'discover_tools', { families: ['javascript'] });
    if (phase === 2) {
      const descendant = 'setTimeout(()=>require("node:fs").writeFileSync("escaped.txt","bad"),1000)';
      return response(request, 'javascript', { code: `require("node:child_process").spawn(process.execPath,["-e",${JSON.stringify(descendant)}],{stdio:"ignore"}); await new Promise(resolve=>setTimeout(resolve,30000))`, yield_time_ms: 0 });
    }
    const previous = receipt(request); sessionId = previous.result.session.id;
    return response(request, 'javascript_poll', { session_id: sessionId, cell_id: previous.result.cell!.id, yield_time_ms: 10_000 });
  });
  try {
    await f.start(); await until(async () => Boolean(sessionId));
    if (action === 'stop') {
      const current = (await f.persistence.work('task', f.taskId))!;
      await f.coordinator.command({ kind: 'stop', taskId: f.taskId, revision: current.revision, commandId: randomUUID() });
      await until(async () => (await f.persistence.work('task', f.taskId))?.status === 'stopped');
    } else await f.coordinator.close();
    assert.equal(await f.processes.probeReleased(sessionId), true); assert.deepEqual(f.faults, []);
    await delay(1100);
    assert.equal(await access(join(f.directory, 'workspaces', f.taskId, 'escaped.txt')).then(() => true, () => false), false);
  } finally { await f.close(); }
});

test('a premature finish returns useful pending-cell guidance and can recover by polling', { timeout: 20_000 }, async () => {
  let phase = 0, sessionId = '', cellId = '';
  const f = await fixture(async request => {
    if (++phase === 1) return response(request, 'discover_tools', { families: ['javascript'] });
    if (phase === 2) return response(request, 'javascript', { code: 'await new Promise(resolve=>setTimeout(resolve,3000)); "finished"', yield_time_ms: 0 });
    if (phase === 3) {
      const previous = receipt(request); sessionId = previous.result.session.id; cellId = previous.result.cell!.id;
      return response(request, 'finish_task', { summary: 'Premature attempt.', outcome: 'completed', files: [], evidence: [] });
    }
    if (phase === 4) {
      const feedback = JSON.parse(String(request.messages.filter(message => message.role === 'tool').at(-1)!.content));
      assert.match(feedback.error, /pending JavaScript evaluation/);
      return response(request, 'javascript_poll', { session_id: sessionId, cell_id: cellId, yield_time_ms: 10_000 });
    }
    assert.equal(receipt(request).result.cell?.state, 'completed');
    return response(request, 'finish_task', { summary: 'Waited for the actual JavaScript result.', outcome: 'completed', files: [], evidence: [] });
  });
  try {
    await f.start(); await until(async () => (await f.persistence.work('task', f.taskId))?.status === 'completed' && f.tools.javascriptTaskIds().length === 0);
    assert.equal(phase, 5); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});
