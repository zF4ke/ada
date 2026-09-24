import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, access } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { TaskCommand } from '../packages/protocol/src/work.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';
import type { KnowledgeOffer } from '../packages/protocol/src/activation.ts';

type Invocation = { id: string; model: string; messages: ChatMessage[] };
type Proposal = NonNullable<ModelAttempt['tools']>[number];
function response(request: Invocation, tools: Proposal[]): ModelAttempt {
  return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
    usage: { inputTokens: 10, outputTokens: 10, cost: 0, accounting: 'observed' }, tools,
    continuation: { role: 'assistant', content: null, tool_calls: tools.map(tool => ({ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) } };
}
const proposal = (name: string, args: Record<string, unknown>): Proposal => ({ id: randomUUID(), name, arguments: args });
async function fixture(respond: (request: Invocation, signal?: AbortSignal) => Promise<ModelAttempt>, retryDelay = () => 5) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada coordinator '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const attempts = new Map<string, ModelAttempt>(), faults: unknown[] = [];
  const models = { async invoke(raw: unknown, signal?: AbortSignal) { const request = raw as Invocation; const result = await respond(request, signal); attempts.set(request.id, result); return result; },
    async attempt(id: string) { return attempts.get(id); }, cancel() {} };
  const work = new WorkCoordinator(persistence, models, new LocalTools(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe'))), 4, retryDelay);
  work.on('fault', error => faults.push(error)); await work.initialize();
  return { directory, persistence, work, faults, async close() {
    await work.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada coordinator '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}
const start = (goal: string): TaskCommand => ({ commandId: randomUUID(), kind: 'start', taskId: randomUUID(), goal, model: 'fixture' });
async function until(predicate: () => Promise<boolean>, timeout = 7000) {
  const end = Date.now() + timeout;
  while (!await predicate()) { if (Date.now() >= end) throw new Error('Expected task state did not arrive.'); await new Promise(resolve => setTimeout(resolve, 10)); }
}
function lastTool(request: Invocation): { operationId: string; outcome: string; result: Record<string, unknown> } | undefined {
  const message = request.messages.filter(message => message.role === 'tool').at(-1);
  return message ? JSON.parse(message.content as string) : undefined;
}

test('task pipeline writes an actual artifact, reads it, and finishes with observed evidence', { timeout: 15000 }, async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    const previous = lastTool(request);
    if (!previous) return response(request, [proposal('write_file', { path: 'report.txt', text: 'Verified report\n', expectedHash: null })]);
    if (previous.result.text === undefined) return response(request, [proposal('read_file', { path: 'report.txt' })]);
    return response(request, [proposal('finish_task', { summary: 'Created and read back the report.', files: [{ path: 'report.txt', hash: previous.result.hash, bytes: previous.result.bytes }], evidence: [previous.operationId] })]);
  });
  try {
    const command = start('Write and verify a report'); await f.work.command(command);
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'completed');
    assert.equal(await readFile(join(f.directory, 'workspaces', command.taskId, 'report.txt'), 'utf8'), 'Verified report\n');
    assert.equal(calls, 3); assert.deepEqual(f.faults, []);
    const attempts = await f.persistence.work('attempts', command.taskId);
    assert.equal(attempts.length, 6); assert.ok(attempts.every(attempt => attempt.outcome === 'succeeded' && attempt.released));
    assert.equal((await f.work.snapshot()).tasks[0]?.intent, 'run');
  } finally { await f.close(); }
});

test('a correction after inference replaces the proposed artifact before any write is dispatched', { timeout: 15000 }, async () => {
  let injected = false, selections = 0;
  const f = await fixture(async request => {
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer; activation?: { records: { content: { text?: string } }[] } } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) {
      selections++;
      return response(request, [proposal('select_knowledge', {
        offerId: offer.id,
        selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Read the owner report requirement and its correction.' })),
        exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'The owner corrected the report color.' })), gaps: [],
      })]);
    }
    const previous = lastTool(request);
    if (previous?.operationId && previous.result.text !== undefined) return response(request, [proposal('finish_task', { summary: 'Wrote the corrected report.', files: [{ path: 'report.txt', hash: previous.result.hash, bytes: previous.result.bytes }], evidence: [previous.operationId] })]);
    if (previous?.operationId && previous.result.hash) return response(request, [proposal('read_file', { path: 'report.txt' })]);
    const green = block.knowledge.activation?.records.some(record => record.content.text?.includes('green'));
    if (!injected) {
      injected = true;
      await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Correction: use green in the report.' } });
    }
    return response(request, [proposal('write_file', { path: 'report.txt', text: green ? 'green' : 'red', expectedHash: null })]);
  });
  try {
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Use red in the report.' } });
    const command = start('Write the report.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(await readFile(join(f.directory, 'workspaces', command.taskId, 'report.txt'), 'utf8'), 'green');
    assert.equal(selections, 2); assert.deepEqual(f.faults, []);
    const writes = (await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'write_file');
    assert.equal(writes.length, 1); assert.equal((writes[0]!.request as { text: string }).text, 'green');
  } finally { await f.close(); }
});

test('transient model failures use separate recorded attempts and stop after the third', { timeout: 15000 }, async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++; return { ...response(request, []), status: 'failed', failure: { code: 'provider_error', retryable: true, retryAfterMs: 1 }, error: 'Fixture 503', continuation: undefined };
  });
  try {
    const command = start('Retry fixture'); await f.work.command(command);
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'waiting');
    assert.equal(calls, 3); assert.deepEqual(f.faults, []);
    const attempts = await f.persistence.work('attempts', command.taskId);
    assert.deepEqual(attempts.map(attempt => attempt.number), [1, 2, 3]);
    assert.equal(new Set(attempts.map(attempt => attempt.operationId)).size, 1);
    assert.equal(new Set(attempts.map(attempt => attempt.id)).size, 3);
  } finally { await f.close(); }
});

test('stop during provider backoff prevents the next model attempt', { timeout: 15000 }, async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++; return { ...response(request, []), status: 'failed', failure: { code: 'provider_error', retryable: true }, error: 'Fixture transient failure' };
  }, () => 10000);
  try {
    const command = start('Stop retry fixture'); await f.work.command(command);
    await until(async () => Boolean((await f.persistence.work('attempts', command.taskId))[0]?.retryAt));
    const task = (await f.work.snapshot()).tasks[0]!;
    await f.work.command({ commandId: randomUUID(), kind: 'stop', taskId: task.id, revision: task.revision });
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'stopped');
    assert.equal(calls, 1); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a consumed child wait cannot restart an exhausted model when unrelated work finishes', { timeout: 15000 }, async () => {
  let failures = 0;
  const f = await fixture(async request => {
    if (request.messages.some(message => message.role === 'user' && message.content === 'Previously waiting parent')) {
      failures++;
      return { ...response(request, []), status: 'failed', failure: { code: 'provider_error', retryable: true }, error: 'Fixture exhausted', continuation: undefined };
    }
    return response(request, [proposal('finish_task', { summary: 'Independent task finished.', evidence: [], files: [] })]);
  });
  try {
    const parent = start('Previously waiting parent');
    await f.persistence.work('apply', parent);
    const claim = (await f.persistence.work('claim', []))!;
    await f.persistence.work('advance', claim, 'ready', { version: 1, step: randomUUID(), stage: 'model', messages: [], children: true }, null);
    // Start scheduling a continuation that has just been woken from a child wait.
    await f.work.command(start('First independent task'));
    await until(async () => (await f.persistence.work('task', parent.taskId))?.status === 'waiting');
    assert.equal(failures, 3);
    const waiting = (await f.persistence.work('task', parent.taskId))!;
    const unrelated = start('Second independent task'); await f.work.command(unrelated);
    await until(async () => (await f.persistence.work('task', unrelated.taskId))?.status === 'completed');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(failures, 3);
    assert.equal((await f.persistence.work('task', parent.taskId))?.revision, waiting.revision);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('stopping a task cancels its real shell before marking it stopped', { timeout: 15000 }, async () => {
  const f = await fixture(async request => response(request, [proposal('run_shell', { script: "while ($true) { Add-Content -LiteralPath 'writes.txt' -Value 'x'; Start-Sleep -Milliseconds 25 }" })]));
  try {
    const command = start('Shell stop fixture'); await f.work.command(command);
    const path = join(f.directory, 'workspaces', command.taskId, 'writes.txt');
    await until(() => access(path).then(() => true, () => false));
    const task = (await f.work.snapshot()).tasks[0]!;
    await f.work.command({ commandId: randomUUID(), kind: 'stop', taskId: task.id, revision: task.revision });
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'stopped');
    const observed = await readFile(path, 'utf8');
    await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(await readFile(path, 'utf8'), observed);
    const shell = (await f.persistence.work('attempts', task.id)).find(attempt => attempt.adapter === 'run_shell');
    assert.equal(shell?.outcome, 'cancelled'); assert.equal(shell?.released, true); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('an old acknowledged pause cannot cancel a newer explicit resume', { timeout: 15000 }, async () => {
  let cancellations = 0, calls = 0;
  const f = await fixture(async (request, signal) => {
    calls++;
    await new Promise<void>(resolve => { if (signal?.aborted) resolve(); else signal?.addEventListener('abort', () => resolve(), { once: true }); });
    cancellations++; return { ...response(request, []), status: 'interrupted', error: 'Stopped fixture' };
  });
  try {
    const command = start('Pause and resume'); await f.work.command(command);
    await until(async () => calls === 1);
    let task = (await f.work.snapshot()).tasks[0]!;
    const pause: TaskCommand = { kind: 'pause', commandId: randomUUID(), taskId: task.id, revision: task.revision };
    await f.work.command(pause);
    await until(async () => cancellations === 1 && (await f.work.snapshot()).tasks[0]?.status === 'waiting');
    task = (await f.work.snapshot()).tasks[0]!;
    await f.work.command({ kind: 'resume', commandId: randomUUID(), taskId: task.id, revision: task.revision });
    await until(async () => calls === 2);
    await f.work.command(pause);
    await new Promise(resolve => setTimeout(resolve, 75));
    assert.equal(cancellations, 1);
    assert.equal((await f.work.snapshot()).tasks[0]?.intent, 'run');
  } finally { await f.close(); }
});
