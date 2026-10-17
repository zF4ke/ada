import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools, workTools } from '../apps/server/src/work/tools.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { ChatMessage, ToolSchema } from '../apps/server/src/models/request.ts';
import type { KnowledgeOffer } from '../packages/protocol/src/activation.ts';

async function until(check: () => Promise<boolean>) {
  const end = Date.now() + 8000;
  while (!await check()) { assert.ok(Date.now() < end, 'Expected task lifecycle transition'); await delay(10); }
}
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada task wait '));
  let persistence: Persistence, work: WorkCoordinator;
  const calls = new Map<string, number>(), contextCalls = new Map<string, number>(), faults: unknown[] = [], attempts = new Map<string, ModelAttempt>();
  const feedback = new Map<string, { running: boolean; waiting: boolean }>();
  class Tools extends LocalTools {
    override async screenTaskState(id: string, running: boolean, waiting: boolean) { feedback.set(id, { running, waiting }); }
  }
  const models = {
    async invoke(raw: unknown) {
      const request = raw as { id: string; sessionId: string; model: string; messages: ChatMessage[]; tools: ToolSchema[] };
      const count = (calls.get(request.sessionId) ?? 0) + 1; calls.set(request.sessionId, count);
      const idle = request.messages.some(message => typeof message.content === 'string' && message.content.includes('Wait for fixture update'));
      if (idle && count > 1) assert.deepEqual(feedback.get(request.sessionId), { running: true, waiting: false }, 'A timer wake must restore computer-use feedback before model inference.');
      const offer = (JSON.parse(String(request.messages.at(-1)!.content)) as { knowledge?: { knowledgeOffer?: KnowledgeOffer } }).knowledge?.knowledgeOffer;
      const name = offer ? 'select_knowledge' : idle && count === 1 ? 'wait_for_update' : 'finish_task';
      assert.ok(request.tools.some(tool => tool.function.name === name), `${name} must be available without a shell`);
      const arguments_: Record<string, unknown> = offer ? { offerId: offer.id, selections: [],
        exclusions: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, reason: 'Independent fixture result.' })),
        reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'irrelevant', reason: 'Independent fixture result.' })), gaps: [] }
        : name === 'wait_for_update' ? { seconds: 2, reason: 'No new fixture message yet.' } : { outcome: 'completed', summary: 'Fixture done.', files: [], evidence: [] };
      if (offer) contextCalls.set(request.sessionId, (contextCalls.get(request.sessionId) ?? 0) + 1);
      const proposal = { id: randomUUID(), name, arguments: arguments_ };
      const result: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [proposal],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: proposal.id, type: 'function', function: { name, arguments: JSON.stringify(arguments_) } }] } };
      attempts.set(result.id, result); return result;
    },
    async attempt(id: string) { return attempts.get(id); }, cancel() {},
  };
  async function open() {
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    work = new WorkCoordinator(persistence, models, new Tools(directory), 1);
    work.on('fault', error => faults.push(error)); await work.initialize();
  }
  await open();
  return { get persistence() { return persistence; }, get work() { return work; }, calls, contextCalls, faults,
    async start(wait = true) { const id = randomUUID(); await work.command({ kind: 'start', commandId: randomUUID(), taskId: id, model: 'fixture', goal: wait ? 'Wait for fixture update' : 'Finish independent fixture' }); return id; },
    async restart() { await work.close(); await persistence.close(); await open(); },
    async close() { await work.close(); await persistence.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); },
  };
}

test('idle monitoring has a bounded wait tool instead of shell sleep and poll turns', () => {
  assert.ok(workTools.some(tool => tool.function.name === 'wait_for_update'));
});

test('a timed wait releases the only worker, survives restart and resumes once without shell polling', async () => {
  const f = await fixture();
  try {
    const id = await f.start();
    await until(async () => (await f.persistence.work('task', id))?.status === 'waiting');
    const saved = (await f.persistence.work('task', id))!.continuation as { wakeAt: string };
    assert.ok(Number.isFinite(Date.parse(saved.wakeAt)));
    await delay(70); assert.equal(f.calls.get(id), 1);
    const other = await f.start(false);
    await until(async () => (await f.persistence.work('task', other))?.status === 'completed');
    assert.equal(f.calls.get(id), 1, 'Idle waiting must not consume model turns');
    await f.restart();
    assert.equal(((await f.persistence.work('task', id))!.continuation as { wakeAt: string }).wakeAt, saved.wakeAt, 'Restart must retain the original deadline');
    await until(async () => (await f.persistence.work('task', id))?.status === 'completed');
    assert.equal(f.calls.get(id), 2 + (f.contextCalls.get(id) ?? 0));
    const operations = await f.persistence.work('attempts', id);
    assert.equal(operations.filter(operation => operation.adapter === 'wait_for_update').length, 1);
    assert.ok(operations.every(operation => !['exec_command', 'write_stdin', 'run_shell'].includes(operation.adapter)));
    assert.deepEqual(f.faults, []);
  } catch (error) {
    console.error(JSON.stringify({ calls: [...f.calls], faults: f.faults.map(String), tasks: (await f.persistence.work('snapshot')).tasks.map(task => ({ id: task.id, status: task.status, reason: task.waitReason, intent: task.intent })) }));
    throw error;
  } finally { await f.close(); }
});

for (const control of ['stop', 'pause'] as const) test(`${control} during a timed wait cannot be undone by its deadline`, async () => {
  const f = await fixture();
  try {
    const id = await f.start();
    await until(async () => (await f.persistence.work('task', id))?.status === 'waiting');
    const task = (await f.persistence.work('task', id))!;
    await f.work.command({ kind: control, commandId: randomUUID(), taskId: id, revision: task.revision });
    await delay(2100);
    assert.equal(f.calls.get(id), 1); assert.equal((await f.persistence.work('task', id))!.intent, control);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('steering a timed wait runs the new goal and the old deadline cannot reopen completion', async () => {
  const f = await fixture();
  try {
    const id = await f.start();
    await until(async () => (await f.persistence.work('task', id))?.status === 'waiting');
    const task = (await f.persistence.work('task', id))!;
    await f.work.command({ kind: 'steer', commandId: randomUUID(), taskId: id, revision: task.revision, goal: 'Finish independent fixture after steering.' });
    await until(async () => (await f.persistence.work('task', id))?.status === 'completed');
    const calls = f.calls.get(id);
    await delay(2100);
    assert.equal(f.calls.get(id), calls); assert.equal((await f.persistence.work('task', id))!.status, 'completed');
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});
