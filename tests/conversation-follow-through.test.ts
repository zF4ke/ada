import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { ConversationFollowThrough } from '../apps/server/src/conversation/follow-through.ts';
import { interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { Persistence } from '../apps/server/src/persistence.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import { followThroughReads, followThroughTools } from '../apps/server/src/conversation/follow-through-tools.ts';
import { CommandError } from '../packages/protocol/src/index.ts';
import { conversationTaskAnswers } from '../packages/protocol/src/conversation-visibility.ts';

async function fixture(run: (store: ConversationStore, path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'Ada follow-through ')), path = join(dir, 'ada.sqlite');
  const store = new ConversationStore(path);
  try { await run(store, path); } finally { store.close(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
function message(store: ConversationStore, content: string, start = false) {
  const command = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content };
  store.accept(command);
  const request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content }], tools: interpretationTools });
  store.interpretation.prepare(command.commandId, request);
  const span = { start: 0, end: content.length, quote: content };
  const handling = store.interpretation.commit(command.commandId, request.id, start ? [{ kind: 'start', goal: 'Investigate the question', span }] : [{ kind: 'reply', text: 'Retained earlier answer', span }]);
  return { ...command, taskId: handling.taskIds[0]! };
}
function finish(store: ConversationStore, result: unknown = { findings: 'The measured total is 42.', summary: 'Research complete.' }) {
  const claim = store.work.claim(); assert.ok(claim);
  return store.work.advance(claim, 'completed', result, null);
}
const bridge = (store: ConversationStore) => Object.fromEntries((['interpretation', 'work', 'schedules', 'search', 'experience', 'knowledge'] as const).map(name => [name,
  async (method: string, ...args: unknown[]) => {
    const target = store[name], operation = Reflect.get(target, method);
    if (typeof operation !== 'function') throw new Error('Unavailable fixture operation.');
    try { return Reflect.apply(operation, target, args); }
    catch (error) {
      if (error instanceof CommandError) throw Object.assign(new Error(error.code), { detail: error.message });
      throw error;
    }
  }])) as Pick<Persistence, 'interpretation' | 'work' | 'schedules' | 'search' | 'experience' | 'knowledge'>;
function completed(id: string, text: string): ModelAttempt {
  return { id, model: 'fixture', startedAt: new Date().toISOString(), status: 'complete', text,
    usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' } };
}

test('a finished Markdown task answer remains the conversation answer without a second composition', async () => fixture(async (store, path) => {
  const source = message(store, 'Give me the full answer with its sources.', true);
  const summary = 'The full answer is **42**. Read the [source](https://example.com/evidence).';
  const task = finish(store, { version: 1, result: { summary, files: [] } });
  assert.equal(conversationTaskAnswers(store.snapshot())[0]?.id, task.id);
  assert.equal(store.interpretation.prepareFollowThrough('Instructions'), undefined, 'Do not start a second answer that can replace the completed Markdown answer.');
  const job = { commandId: source.commandId, taskId: task.id, taskRevision: task.revision, watermark: 1,
    request: parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: source.content }], tools: [] }) };
  const handling = store.interpretation.get(source.commandId)!;
  const db = new Database(path);
  try { db.prepare('UPDATE input_handling SET value=? WHERE command_id=?').run(JSON.stringify({ ...handling, followThrough: { [task.id]: { job } } }), source.commandId); }
  finally { db.close(); }
  assert.equal(store.interpretation.commitFollowThrough(job, 'A shorter answer without the source.'), false, 'Queued pre-upgrade composition must not replace the final answer.');
  assert.equal(store.interpretation.continueFollowThrough(job, []), undefined);
  assert.equal(store.interpretation.requestFollowThroughContinuation(job, { goal: 'Repeat the work', reason: 'Rephrase the answer' }), false);
  assert.equal(conversationTaskAnswers(store.snapshot())[0]?.id, task.id);
}));

test('follow-through readiness does not read histories of unrelated unfinished tasks', async () => fixture(async store => {
  const taskId = randomUUID();
  store.work.apply({ kind: 'start', commandId: randomUUID(), taskId, model: 'fixture', goal: 'Unrelated retained work.' });
  const read = store.work.task.bind(store.work);
  store.work.task = id => { assert.notEqual(id, taskId, 'An ineligible task history must not be materialized for reply readiness.'); return read(id); };
  assert.equal(store.interpretation.prepareFollowThrough('Instructions'), undefined);
}));
function proposed(id: string, tools: NonNullable<ModelAttempt['tools']>): ModelAttempt {
  return { ...completed(id, ''), tools, continuation: { role: 'assistant', content: null,
    tool_calls: tools.map(tool => ({ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) } };
}
async function until(predicate: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!predicate()) { if (Date.now() > deadline) throw new Error('Expected follow-through did not arrive.'); await new Promise(resolve => setTimeout(resolve, 5)); }
}

test('fake compositor answers exact question from history and findings once across restart', async () => fixture(async (store, path) => {
  message(store, 'Earlier context matters.');
  const source = message(store, 'What does the measured total mean for me? café?', true); finish(store);
  let calls = 0;
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async raw => {
    const request = parseModelRequest(raw);
    calls++; assert.equal(request.model, 'fixture');
    const context = JSON.parse(request.messages[1]!.content as string);
    assert.equal(context.originalQuestion, source.content);
    assert.equal(context.history[0].content, 'Earlier context matters.');
    assert.equal(context.history[0].consequences[0].text, 'Retained earlier answer');
    assert.equal(context.task.continuation.findings, 'The measured total is 42.');
    assert.deepEqual(request.tools, followThroughTools);
    return completed(request.id, 'Your measured total is 42. This is the value relevant to your question.');
  }, attempt: async () => undefined });
  worker.kick(); worker.kick();
  await until(() => !!store.interpretation.get(source.commandId)?.taskReplies?.length); await worker.close();
  assert.equal(calls, 1);
  const job = store.interpretation.prepareFollowThrough('Instructions'); assert.equal(job, undefined);
  const reopened = new ConversationStore(path);
  try {
    assert.equal(reopened.interpretation.prepareFollowThrough('Instructions'), undefined);
    const handling = reopened.interpretation.get(source.commandId)!;
    assert.equal(handling.taskReplies?.length, 1);
    assert.equal(handling.consequences.at(-1)?.kind, 'reply');
  } finally { reopened.close(); }
}));

test('new owner input fences in-flight answer and newest correction enters replacement context', async () => fixture(async store => {
  const source = message(store, 'Explain the total.', true); finish(store);
  const stale = store.interpretation.prepareFollowThrough('Instructions')!;
  const correction = message(store, 'Use euros, not dollars.');
  assert.equal(store.interpretation.commitFollowThrough(stale, 'Stale dollar answer'), false);
  const fresh = store.interpretation.prepareFollowThrough('Instructions')!;
  assert.notEqual(fresh.request.id, stale.request.id);
  assert.ok(JSON.parse(fresh.request.messages[1]!.content as string).history.some((item: { commandId: string }) => item.commandId === correction.commandId));
  assert.equal(store.interpretation.commitFollowThrough(fresh, 'The total is 42 euros.'), true);
  assert.equal(store.interpretation.commitFollowThrough(fresh, 'Duplicate'), false);
  assert.equal(store.interpretation.get(source.commandId)?.taskReplies?.length, 1);
}));

test('stop intent preserves completed findings and prevents pending publication', async () => fixture(async store => {
  const source = message(store, 'Find the total.', true); const task = finish(store);
  const job = store.interpretation.prepareFollowThrough('Instructions')!;
  store.work.apply({ kind: 'stop', taskId: task.id, revision: task.revision, commandId: randomUUID() });
  assert.equal(store.work.task(task.id)?.status, 'completed');
  assert.deepEqual(store.work.task(task.id)?.continuation, task.continuation);
  assert.equal(store.interpretation.commitFollowThrough(job, 'Canceled result'), false);
  assert.equal(store.interpretation.prepareFollowThrough('Instructions'), undefined);
  assert.equal(store.interpretation.get(source.commandId)?.taskReplies, undefined);
}));

test('historical completed tasks stay silent while unfinished activation tasks remain eligible', async () => fixture(async (store, path) => {
  const old = message(store, 'Old finished question', true); finish(store);
  const current = message(store, 'Unfinished question', true);
  const db = new Database(path);
  try { db.prepare("UPDATE input_handling SET value=json_remove(value,'$.followThroughEligible')").run(); } finally { db.close(); }
  store.interpretation.initializeFollowThrough(); finish(store);
  const job = store.interpretation.prepareFollowThrough('Instructions')!;
  assert.equal(job.taskId, current.taskId); assert.notEqual(job.taskId, old.taskId);
}));

test('large history and findings retain latest corrections within bounded context', async () => fixture(async store => {
  for (let index = 0; index < 30; index++) message(store, `Earlier ${index}: ${'a'.repeat(2000)}`);
  const source = message(store, 'Exact question', true); finish(store, { findings: 'x'.repeat(500_000) });
  for (let index = 0; index < 40; index++) message(store, `Later ${index}: ${'b'.repeat(2000)}`);
  const job = store.interpretation.prepareFollowThrough('Instructions')!;
  const context = JSON.parse(job.request.messages[1]!.content as string);
  assert.equal(context.originalQuestion, source.content); assert.equal(context.history.length, 56);
  assert.ok(context.history.at(-1).content.excerpt.startsWith('"Later 39:'));
  assert.equal(context.task.continuation.truncated, true);
  assert.ok(JSON.stringify(job.request).length < 200_000);
}));

test('durable retry cap retains error and lets unrelated tasks proceed', async () => fixture(async store => {
  const first = message(store, 'First question', true); finish(store);
  const second = message(store, 'Second question', true); finish(store);
  for (let attempt = 0; attempt < 3; attempt++) {
    const job = store.interpretation.prepareFollowThrough('Instructions')!;
    assert.equal(job.taskId, first.taskId); store.interpretation.retryFollowThrough(job, 'Fixture failure');
  }
  const next = store.interpretation.prepareFollowThrough('Instructions')!; assert.equal(next.taskId, second.taskId);
  const state = store.interpretation.get(first.commandId) as unknown as { followThrough: Record<string, { failures: number; error: string }> };
  assert.equal(state.followThrough[first.taskId]!.failures, 3); assert.equal(state.followThrough[first.taskId]!.error, 'Fixture failure');
  message(store, 'Please retry with the new context.');
  assert.equal(store.interpretation.prepareFollowThrough('Instructions')?.taskId, first.taskId);
}));

test('shutdown aborts a pending fake compose without publishing', async () => fixture(async store => {
  const source = message(store, 'Question', true); finish(store); let entered = false;
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async (_request, signal) => {
    entered = true; return await new Promise<ModelAttempt>((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true }));
  }, attempt: async () => undefined });
  worker.kick(); await until(() => entered); await worker.close();
  assert.equal(store.interpretation.get(source.commandId)?.taskReplies, undefined);
}));
test('child findings enter only the parent answer', async () => fixture(async store => {
  const source = message(store, 'Compare the findings.', true);
  const parent = store.work.task(source.taskId)!;
  const [child] = store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(),
    sourceCommandId: source.commandId, goal: 'Check one figure', model: parent.model,
    parent: { id: parent.id, revision: parent.revision } });
  assert.ok(child);
  const childClaim = store.work.claim([parent.id]); assert.ok(childClaim);
  assert.equal(childClaim.taskId, child.id);
  store.work.advance(childClaim, 'completed', { findings: 'Child figure is 17.' }, null);
  finish(store);
  const job = store.interpretation.prepareFollowThrough('Instructions')!;
  assert.equal(job.taskId, parent.id);
  const context = JSON.parse(job.request.messages[1]!.content as string);
  assert.equal(context.childResults[0].id, child.id);
  assert.equal(context.childResults[0].result.findings, 'Child figure is 17.');
  assert.equal(store.interpretation.commitFollowThrough(job, 'The parent comparison uses 17.'), true);
  assert.equal(store.interpretation.prepareFollowThrough('Instructions'), undefined);
  assert.equal(store.interpretation.get(source.commandId)?.taskReplies?.length, 1);
}));

test('correction during fake composition replaces stale text', async () => fixture(async store => {
  const source = message(store, 'Explain my total.', true); finish(store);
  let release!: () => void, calls = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async raw => {
    const request = parseModelRequest(raw);
    calls++;
    if (calls === 1) { await gate; return completed(request.id, 'Stale dollars.'); }
    const context = JSON.parse(request.messages[1]!.content as string);
    assert.ok(context.history.some((item: { content: string }) => item.content === 'Use euros.'));
    return completed(request.id, 'The total is 42 euros.');
  }, attempt: async () => undefined });
  try {
    worker.kick(); await until(() => calls === 1);
    message(store, 'Use euros.'); release(); worker.kick();
    await until(() => !!store.interpretation.get(source.commandId)?.taskReplies?.length);
    assert.equal(store.interpretation.get(source.commandId)?.consequences.at(-1)?.kind, 'reply');
    assert.equal((store.interpretation.get(source.commandId)?.consequences.at(-1) as { text: string }).text, 'The total is 42 euros.');
    assert.equal(calls, 2);
  } finally { release(); await worker.close(); }
}));

test('concurrent fake compositors commit one answer', async () => fixture(async store => {
  const source = message(store, 'Question', true); finish(store);
  let entered = 0, release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const models = { invoke: async (raw: unknown) => {
    const request = parseModelRequest(raw);
    entered++; await gate; return completed(request.id, 'One retained answer.');
  }, attempt: async () => undefined };
  const first = new ConversationFollowThrough(bridge(store), models), second = new ConversationFollowThrough(bridge(store), models);
  try {
    first.kick(); second.kick(); await until(() => entered === 2); release();
    await until(() => !!store.interpretation.get(source.commandId)?.taskReplies?.length);
    await Promise.all([first.close(), second.close()]);
    assert.equal(store.interpretation.get(source.commandId)?.taskReplies?.length, 1);
    assert.equal(store.interpretation.get(source.commandId)?.consequences.filter(item => item.kind === 'reply').length, 1);
  } finally { release(); await Promise.all([first.close(), second.close()]); }
}));
test('pause fences a completed answer and resume keeps findings without rerunning work', async () => fixture(async store => {
  const source = message(store, 'Explain the total.', true); const task = finish(store);
  const stale = store.interpretation.prepareFollowThrough('Instructions')!;
  const [paused] = store.work.apply({ kind: 'pause', taskId: task.id, revision: task.revision, commandId: randomUUID() });
  assert.equal(paused!.status, 'completed');
  assert.equal(store.interpretation.commitFollowThrough(stale, 'Paused answer'), false);
  assert.equal(store.interpretation.prepareFollowThrough('Instructions'), undefined);
  const [resumed] = store.work.apply({ kind: 'resume', taskId: task.id, revision: paused!.revision, commandId: randomUUID() });
  assert.equal(resumed!.status, 'completed'); assert.deepEqual(resumed!.continuation, task.continuation);
  const fresh = store.interpretation.prepareFollowThrough('Instructions')!;
  assert.equal(store.interpretation.commitFollowThrough(fresh, 'The total is 42.'), true);
  assert.equal(store.interpretation.get(source.commandId)?.taskReplies?.length, 1);
}));

test('oversized fake answer records a bounded retry failure without publication', async () => fixture(async store => {
  const source = message(store, 'Question', true); finish(store);
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async raw => completed(parseModelRequest(raw).id, 'x'.repeat(64_001)), attempt: async () => undefined });
  let fault = false; worker.on('fault', () => { fault = true; });
  try {
    worker.kick(); await until(() => fault);
    const state = store.interpretation.get(source.commandId) as unknown as { followThrough: Record<string, { failures: number }> };
    assert.equal(state.followThrough[source.taskId]!.failures, 1);
    assert.equal(store.interpretation.get(source.commandId)?.taskReplies, undefined);
  } finally { await worker.close(); }
}));
test('real final answer bypasses composition even after oversized work history', async () => fixture(async store => {
  message(store, 'What did you find?', true);
  const task = finish(store, { messages: [{ role: 'tool', content: 'x'.repeat(500_000) }], result: { summary: 'The measured total is 42.', files: [], evidence: ['verified-operation'] } });
  assert.equal(store.interpretation.prepareFollowThrough('Instructions'), undefined);
  const result = (conversationTaskAnswers(store.snapshot())[0]!.continuation as { result: { summary: string; evidence: string[] } }).result;
  assert.equal(result.summary, 'The measured total is 42.');
  assert.deepEqual((store.work.task(task.id)!.continuation as { result: { evidence: string[] } }).result.evidence, ['verified-operation']);
}));

test('task answers can inspect findings in the same durable response loop', async () => fixture(async store => {
  const source = message(store, 'Was the measured total checked?', true); finish(store);
  let calls = 0;
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async raw => {
    const request = parseModelRequest(raw); calls++;
    if (calls === 1) return proposed(request.id, [{ id: 'status', name: 'inspect_task_progress', arguments: { taskId: source.taskId } }]);
    const receipt = request.messages.at(-1)!;
    assert.equal(JSON.parse(request.messages[1]!.content as string).originalQuestion, source.content);
    assert.equal(receipt.role, 'tool'); assert.equal(receipt.tool_call_id, 'status');
    assert.equal(JSON.parse(receipt.content as string).status, 'completed');
    assert.equal(request.messages.at(-2)!.role, 'assistant');
    return completed(request.id, 'The task retained a measured total of 42.');
  }, attempt: async () => undefined });
  try {
    worker.kick(); await until(() => !!store.interpretation.get(source.commandId)?.taskReplies?.length);
    assert.equal(calls, 2);
    assert.equal(store.work.snapshot().tasks.length, 1);
  } finally { await worker.close(); }
}));

test('task answer read validation reaches the model so it can repair without owner intervention', async () => fixture(async store => {
  const source = message(store, 'What did you find?', true); finish(store);
  let calls = 0;
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async raw => {
    const request = parseModelRequest(raw); calls++;
    if (calls === 1) return proposed(request.id, [{ id: 'bad-read', name: 'conversation_history', arguments: { query: 'x'.repeat(1001) } }]);
    const receipt = JSON.parse(request.messages.at(-1)!.content as string);
    assert.equal(receipt.error.tool, 'conversation_history'); assert.equal(receipt.error.code, 'invalid_input');
    assert.match(receipt.error.message, /history lookup/);
    return completed(request.id, 'The measured total is 42.');
  }, attempt: async () => undefined });
  try {
    worker.kick(); await until(() => !!store.interpretation.get(source.commandId)?.taskReplies?.length);
    assert.equal(calls, 2);
  } finally { await worker.close(); }
}));

test('a concrete unfinished original request can schedule linked follow-on work explicitly', async () => fixture(async store => {
  const source = message(store, 'Measure the total and verify the result.', true); finish(store);
  let calls = 0;
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async raw => {
    const request = parseModelRequest(raw); calls++;
    assert.equal(calls, 1);
    return proposed(request.id, [{ id: 'continue', name: 'request_task_continuation', arguments: {
      goal: 'Verify the measured total against the source records.', reason: 'The original request requires verification, but the retained findings only contain a measurement.',
    } }]);
  }, attempt: async () => undefined });
  try {
    worker.kick(); await until(() => store.work.snapshot().tasks.length === 2);
    assert.equal(store.work.task(source.taskId)?.status, 'completed');
    assert.equal(store.work.snapshot().tasks.filter(task => task.sourceCommandId === source.commandId).length, 2);
    assert.equal(calls, 1);
  } finally { await worker.close(); }
}));

test('mixed continuation and read calls cannot start more work', async () => fixture(async store => {
  const source = message(store, 'Explain the total.', true); finish(store);
  let calls = 0;
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async raw => {
    const request = parseModelRequest(raw); calls++;
    if (calls === 1) return proposed(request.id, [
      { id: 'continue', name: 'request_task_continuation', arguments: { goal: 'Do more work', reason: 'Unresolved' } },
      { id: 'read', name: 'inspect_task_progress', arguments: { taskId: source.taskId } },
    ]);
    const error = request.messages.find(item => item.tool_call_id === 'continue');
    assert.match(JSON.parse(error!.content as string).error.message, /alone/);
    return completed(request.id, 'The total is 42.');
  }, attempt: async () => undefined });
  try {
    worker.kick(); await until(() => !!store.interpretation.get(source.commandId)?.taskReplies?.length);
    assert.equal(store.work.snapshot().tasks.length, 1);
  } finally { await worker.close(); }
}));

test('read receipts survive restart and do not repeat the completed lookup', async () => fixture(async (store, path) => {
  const source = message(store, 'Was the result checked?', true); finish(store);
  const job = store.interpretation.prepareFollowThrough('Instructions', followThroughTools)!;
  const result = proposed(job.request.id, [{ id: 'status', name: 'inspect_task_progress', arguments: { taskId: source.taskId } }]);
  const read = await followThroughReads(bridge(store), job, result, new AbortController().signal);
  store.interpretation.continueFollowThrough(job, read.messages, read.rejected);
  const reopened = new ConversationStore(path);
  let calls = 0;
  const worker = new ConversationFollowThrough(bridge(reopened), { invoke: async raw => {
    calls++; const request = parseModelRequest(raw);
    assert.equal(JSON.parse(request.messages[1]!.content as string).originalQuestion, source.content);
    assert.equal(request.messages.at(-1)!.tool_call_id, 'status');
    return completed(request.id, 'The retained measurement is 42.');
  }, attempt: async () => undefined });
  try {
    worker.kick(); await until(() => !!reopened.interpretation.get(source.commandId)?.taskReplies?.length);
    assert.equal(calls, 1);
  } finally { await worker.close(); reopened.close(); }
}));

test('new owner input fences read receipts and continuation decisions', async () => fixture(async store => {
  const source = message(store, 'Verify the total.', true); finish(store);
  const job = store.interpretation.prepareFollowThrough('Instructions', followThroughTools)!;
  const result = proposed(job.request.id, [{ id: 'status', name: 'inspect_task_progress', arguments: { taskId: source.taskId } }]);
  const read = await followThroughReads(bridge(store), job, result, new AbortController().signal);
  message(store, 'Stop extending this, just explain the saved result.');
  assert.equal(store.interpretation.continueFollowThrough(job, read.messages), undefined);
  assert.equal(store.interpretation.requestFollowThroughContinuation(job, { goal: 'Verify the total', reason: 'Not verified' }), false);
  assert.equal(store.work.snapshot().tasks.length, 1);
  const fresh = store.interpretation.prepareFollowThrough('Instructions', followThroughTools)!;
  assert.notEqual(fresh.request.id, job.request.id);
  assert.equal(fresh.request.messages.filter(item => item.role === 'tool').length, 0);
}));

test('repeated continuation decisions start only one linked task', async () => fixture(async store => {
  const source = message(store, 'Measure and verify the total.', true); finish(store);
  const job = store.interpretation.prepareFollowThrough('Instructions', followThroughTools)!;
  const request = { goal: 'Verify the measured total.', reason: 'No verification was recorded.' };
  assert.equal(store.interpretation.requestFollowThroughContinuation(job, request), true);
  assert.equal(store.interpretation.requestFollowThroughContinuation(job, request), false);
  assert.equal(store.work.snapshot().tasks.length, 2);
  assert.equal(store.interpretation.prepareFollowThrough('Instructions', followThroughTools), undefined);
  assert.equal(store.work.task(source.taskId)?.status, 'completed');
}));

test('continuation chains retain prior requests and use the original goal without recursive nesting', async () => fixture(async store => {
  const source = message(store, 'Measure and verify the total.', true); finish(store);
  const first = { goal: 'Check the source total.', reason: 'The source was not checked.' };
  const second = { goal: 'Compare the independent count.', reason: 'The source total is checked, but the independent count differs.' };
  const rootJob = store.interpretation.prepareFollowThrough('Instructions', followThroughTools)!;
  store.interpretation.requestFollowThroughContinuation(rootJob, first); finish(store);
  const nextJob = store.interpretation.prepareFollowThrough('Instructions', followThroughTools)!;
  const context = JSON.parse(nextJob.request.messages[1]!.content as string);
  assert.equal(context.originalTaskId, source.taskId);
  assert.equal(context.priorContinuations.total, 1);
  assert.equal(context.priorContinuations.items[0].goal, first.goal);
  store.interpretation.requestFollowThroughContinuation(nextJob, second); finish(store);
  const lastJob = store.interpretation.prepareFollowThrough('Instructions', followThroughTools)!;
  const lastTask = store.work.task(lastJob.taskId)!;
  assert.equal((lastTask.goal.match(/Continue the unfinished part/g) ?? []).length, 1);
  assert.match(lastTask.goal, /Original task goal:\nInvestigate the question/);
  assert.throws(() => store.interpretation.requestFollowThroughContinuation(lastJob, first), /already requested/);
  assert.equal(store.work.snapshot().tasks.length, 3);
  assert.equal(store.work.task(source.taskId)?.status, 'completed');
}));

test('a rejected duplicate continuation gives immediate corrective feedback before a new actionable step', async () => fixture(async store => {
  const source = message(store, 'Measure and verify the total.', true); finish(store);
  const duplicate = { goal: 'Check the source total.', reason: 'The source was not checked.' };
  store.interpretation.requestFollowThroughContinuation(store.interpretation.prepareFollowThrough('Instructions')!, duplicate);
  finish(store);
  let calls = 0;
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async raw => {
    const request = parseModelRequest(raw); calls++;
    if (calls === 1) return proposed(request.id, [{ id: 'duplicate', name: 'request_task_continuation', arguments: duplicate }]);
    const receipt = JSON.parse(request.messages.at(-1)!.content as string);
    assert.equal(receipt.error.code, 'invalid_input');
    assert.match(receipt.error.message, /already requested/);
    assert.equal(JSON.parse(request.messages[1]!.content as string).originalQuestion, source.content);
    return proposed(request.id, [{ id: 'corrected', name: 'request_task_continuation', arguments: {
      goal: 'Compare the independent count.', reason: 'The source check succeeded, but an independent count differs.',
    } }]);
  }, attempt: async () => undefined });
  try {
    worker.kick(); await until(() => store.work.snapshot().tasks.length === 3);
    assert.equal(calls, 2);
  } finally { await worker.close(); }
}));

test('malformed continuation arguments become model feedback without retrying the same call on a timer', async () => fixture(async store => {
  const source = message(store, 'Explain the total.', true); finish(store);
  let calls = 0;
  const worker = new ConversationFollowThrough(bridge(store), { invoke: async raw => {
    const request = parseModelRequest(raw); calls++;
    if (calls === 1) return proposed(request.id, [{ id: 'empty', name: 'request_task_continuation', arguments: { goal: '', reason: 'Missing check' } }]);
    const receipt = JSON.parse(request.messages.at(-1)!.content as string);
    assert.match(receipt.error.message, /nonempty goal/);
    return completed(request.id, 'The retained total is 42.');
  }, attempt: async () => undefined });
  try {
    worker.kick(); await until(() => !!store.interpretation.get(source.commandId)?.taskReplies?.length);
    assert.equal(calls, 2); assert.equal(store.work.snapshot().tasks.length, 1);
  } finally { await worker.close(); }
}));

test('a provider input limit shrinks optional answer context before retrying and releases the isolated session', async () => fixture(async store => {
  for (let index = 0; index < 24; index++) message(store, `Earlier detail ${index}: ${'context '.repeat(150)}`);
  const source = message(store, 'Explain the measured result.', true); finish(store);
  const requests: ReturnType<typeof parseModelRequest>[] = [], released: string[] = [];
  const worker = new ConversationFollowThrough(bridge(store), { contextWindow: async () => 50000,
    releaseSession: async id => { released.push(id); }, invoke: async raw => {
      const request = parseModelRequest(raw); requests.push(request);
      return requests.length === 1 ? { ...completed(request.id, ''), status: 'failed', failure: { code: 'input_limit', retryable: false } }
        : completed(request.id, 'The verified total is 42.');
    }, attempt: async () => undefined });
  try {
    worker.kick(); await until(() => !!store.interpretation.get(source.commandId)?.taskReplies?.length);
    assert.equal(requests.length, 2);
    assert.ok(JSON.stringify(requests[1]!.messages).length < JSON.stringify(requests[0]!.messages).length);
    assert.equal(JSON.parse(requests[1]!.messages[1]!.content as string).originalQuestion, source.content);
    assert.deepEqual(released, [`conversation-follow-through-${source.taskId}`]);
  } finally { await worker.close(); }
}));
