import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

test('Codex quota waiting frees the worker and resumes from its retained deadline', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada quota wait ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const quotaTask = randomUUID(), otherTask = randomUUID(), attempts = new Map<string, ModelAttempt>(), calls = new Map<string, number>(), faults: unknown[] = [];
  const models = { cancel() {}, async attempt(id: string) { return attempts.get(id); }, async invoke(raw: unknown): Promise<ModelAttempt> {
    const request = parseModelRequest(raw), count = (calls.get(request.sessionId!) ?? 0) + 1; calls.set(request.sessionId!, count);
    const limited = request.sessionId === quotaTask && count === 1, id = randomUUID(), args = { question: 'Fixture complete.' };
    const result: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), status: limited ? 'failed' : 'complete', text: '',
      usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' },
      ...(limited ? { error: 'Your Codex allowance is exhausted. Retry when it resets.', failure: { code: 'codex_usageLimitExceeded', retryable: false, retryAfterMs: 2500 } } : {
        tools: [{ id, name: 'ask_owner', arguments: args }], continuation: { role: 'assistant' as const, content: null,
          tool_calls: [{ id, type: 'function' as const, function: { name: 'ask_owner', arguments: JSON.stringify(args) } }] } }) };
    attempts.set(request.id, result); return result;
  } };
  const open = async () => { const coordinator = new WorkCoordinator(persistence, models, new LocalTools(directory), 1); coordinator.on('fault', e => faults.push(e)); await coordinator.initialize(); return coordinator; };
  let work = await open();
  const until = async (predicate: () => Promise<boolean>) => { const end = Date.now() + 5000; while (!await predicate()) { assert.ok(Date.now() < end); assert.deepEqual(faults, []); await new Promise(done => setTimeout(done, 10)); } };
  try {
    await work.command({ kind: 'start', commandId: randomUUID(), taskId: quotaTask, goal: 'Wait for disposable quota.', model: 'fixture' });
    await until(async () => (await persistence.work('task', quotaTask))?.status === 'waiting');
    const saved = (await persistence.work('task', quotaTask))!;
    assert.equal(saved.waitReason, 'Your Codex allowance is exhausted. Ada will retry automatically.');
    assert.ok(Date.parse((saved.continuation as { wakeAt: string }).wakeAt) > Date.now());
    const presented = (await persistence.snapshot()).tasks?.find(task => task.id === quotaTask);
    assert.equal((presented?.continuation as { providerFailure?: { message: string } })?.providerFailure?.message, saved.waitReason, 'The main conversation must receive the provider failure without private model messages.');
    await work.close(); work = await open();
    assert.equal((await persistence.work('task', quotaTask))?.status, 'waiting', 'Restart must preserve the quota deadline.');
    await work.command({ kind: 'start', commandId: randomUUID(), taskId: otherTask, goal: 'Use the available worker.', model: 'fixture' });
    await until(async () => calls.has(otherTask));
    assert.equal(calls.get(quotaTask), 1, 'Other work must run before the quota deadline.');
    await until(async () => calls.get(quotaTask) === 2 && (await persistence.work('task', quotaTask))?.status === 'waiting');
    assert.deepEqual(faults, []);
    assert.equal((await persistence.work('attempts', quotaTask)).filter(a => a.adapter === 'model').length, 2);
  } finally { await work.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
