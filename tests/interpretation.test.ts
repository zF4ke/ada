import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter, interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { defaultConfiguration } from '../apps/server/src/models/service.ts';
import { mergeEvent, type InputCommand, type Snapshot } from '../packages/protocol/src/index.ts';
import { parseConsequences, type Consequence } from '../packages/protocol/src/interpretation.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

const input = (content: string): InputCommand => ({ version: 1, commandId: randomUUID(), conversationId: 'main', content });
const evidence = (content: string) => ({ span: { start: 0, end: content.length, quote: content } });
const request = () => parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: 'Interpret fixture' }], tools: interpretationTools });

test('an owner resume binds the retained task to the model used for the new message', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    const taskId = randomUUID();
    store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Merge the update', model: 'muse-spark-1.3-contributor-free' });
    const claim = store.work.claim()!;
    store.work.advance(claim, 'waiting', { version: 1, stage: 'model', step: randomUUID(), messages: [], blocked: true }, 'Zen’s current free offer could not be verified.');
    const source = input('Resume the merge with the model I selected.'); store.accept(source);
    const attempt = { ...request(), model: 'codex/gpt-6.1-sol' }; store.interpretation.prepare(source.commandId, attempt);
    const revision = store.work.task(taskId)!.revision;
    store.interpretation.commit(source.commandId, attempt.id, [{ kind: 'resume', taskId, revision, ...evidence(source.content) }]);
    const resumed = store.work.task(taskId)!;
    assert.equal(resumed.model, attempt.model);
    assert.equal(resumed.status, 'ready');
    assert.equal(resumed.waitReason, null);
    assert.equal(store.work.snapshot().tasks.length, 1, 'Continue the same task instead of duplicating the merge.');
  } finally { store.close(); await cleanup(dir); }
});
async function directory() { return mkdtemp(join(tmpdir(), 'Ada interpretation ')); }
async function cleanup(path: string) {
  assert.equal(dirname(resolve(path)), resolve(tmpdir())); assert.ok(basename(path).startsWith('Ada interpretation '));
  await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
async function until(predicate: () => Promise<boolean>) {
  const end = Date.now() + 5000;
  while (!await predicate()) { if (Date.now() > end) throw new Error('Expected interpretation did not arrive.'); await new Promise(resolve => setTimeout(resolve, 10)); }
}

test('mixed consequences commit once with exact sources, task creation, and stable receipts', async () => {
  const dir = await directory(), path = join(dir, 'ada.sqlite'); let store = new ConversationStore(path);
  const source = input('Remember café ☕. Write a report.');
  try {
    const receipt = store.accept(source), attempt = request(); store.interpretation.prepare(source.commandId, attempt);
    const consequences: Consequence[] = [{ kind: 'note', meaning: 'Remember café.', span: { start: 0, end: 16, quote: source.content.slice(0, 16) } },
      { kind: 'start', goal: 'Write a report.', span: { start: 16, end: source.content.length, quote: source.content.slice(16) } }];
    const handled = store.interpretation.commit(source.commandId, attempt.id, consequences);
    assert.equal(handled.status, 'handled'); assert.equal(handled.taskIds.length, 1);
    const knowledge = store.knowledge.input(source.commandId)!;
    assert.equal(knowledge.interpretations.length, 1);
    assert.deepEqual(handled.knowledgeIds, knowledge.interpretations.map(record => record.recordId));
    const interpretation = knowledge.interpretations[0]!;
    assert.equal(interpretation.content.kind, 'statement');
    if (interpretation.content.kind !== 'statement') throw new Error('Expected a retained statement');
    assert.equal(interpretation.content.mode, 'inference');
    assert.equal(interpretation.content.uncertainty, 'unknown');
    assert.deepEqual(store.knowledge.lineage(interpretation.recordId).map(record => record.revisionId), [knowledge.source.revisionId]);
    assert.equal(store.work.snapshot().tasks[0]?.sourceCommandId, source.commandId);
    assert.deepEqual(store.accept(source), receipt);
    const snapshot = store.snapshot(); let replay: Snapshot = { version: 1, sequence: 0, messages: [] };
    for (const event of store.events(0)) replay = mergeEvent(replay, event);
    assert.deepEqual(replay.messages, snapshot.messages); assert.deepEqual(replay.tasks, snapshot.tasks); assert.deepEqual(replay.handling, snapshot.handling);
    store.close(); store = new ConversationStore(path);
    assert.deepEqual(store.interpretation.commit(source.commandId, attempt.id, consequences), handled);
    assert.equal(store.work.snapshot().tasks.length, 1);
    assert.throws(() => store.interpretation.commit(source.commandId, attempt.id, []), /different consequences/);
  } finally { store.close(); await cleanup(dir); }
});

test('quiet input creates a scoped preference once, then revises it with both original sources intact', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    const first = input('I prefer compact tables for reports.'); store.accept(first);
    const original = store.knowledge.input(first.commandId)!.source;
    const attempt = request(); store.interpretation.prepare(first.commandId, attempt);
    const consequences: Consequence[] = [{ kind: 'note', meaning: 'Compact tables for reports.', ...evidence(first.content) }];
    const changes = [{ consequenceIndex: 0, content: { kind: 'statement', mode: 'preference', text: 'Compact tables for reports.', uncertainty: 'asserted',
      scope: { mode: 'contextual', basis: 'explicit', description: 'Reports.', entities: ['reports'] } },
      links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId, ...evidence(first.content) }] }];
    const handled = store.interpretation.commit(first.commandId, attempt.id, consequences, changes);
    assert.deepEqual(store.interpretation.commit(first.commandId, attempt.id, consequences, changes), handled);
    assert.equal(handled.consequences.length, 1); assert.equal(handled.knowledgeIds?.length, 1);
    const preference = store.knowledge.inspect(handled.knowledgeIds![0]!)!;
    assert.deepEqual(preference.content, changes[0]!.content);
    assert.equal(store.knowledge.browse().records.length, 2, 'No duplicate provisional statement');
    const second = input('Except when a report table becomes hard to read.'); store.accept(second);
    const correction = store.knowledge.input(second.commandId)!.source, next = request(); store.interpretation.prepare(second.commandId, next);
    store.interpretation.commit(second.commandId, next.id, [{ kind: 'note', meaning: 'Readability qualifies compact report tables.', ...evidence(second.content) }], [{
      ...changes[0], recordId: preference.recordId, baseRevisionId: preference.revisionId,
      content: { ...changes[0]!.content, text: 'Prefer compact tables in reports when they remain readable.' },
      links: [...changes[0]!.links, { role: 'derived_from', recordId: correction.recordId, revisionId: correction.revisionId, ...evidence(second.content) }],
    }]);
    assert.equal(store.knowledge.history(preference.recordId).length, 2);
    assert.equal(store.knowledge.inspect(original.recordId)?.content.kind, 'source');
    assert.equal(store.knowledge.inspect(correction.recordId)?.content.kind, 'source');
    assert.deepEqual(new Set(store.knowledge.lineage(preference.recordId).map(record => record.recordId)), new Set([original.recordId, correction.recordId]));
    assert.equal(store.work.snapshot().tasks.length, 0);
  } finally { store.close(); await cleanup(dir); }
});

test('structured knowledge cannot promote tentative notes or commit separately from task controls', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    const first = input('Maybe use compact tables. Write a report.'); store.accept(first);
    const original = store.knowledge.input(first.commandId)!.source, attempt = request(); store.interpretation.prepare(first.commandId, attempt);
    const consequences: Consequence[] = [{ kind: 'tentative', meaning: 'Compact tables may help.', ...evidence(first.content) }, { kind: 'start', goal: 'Write a report.', ...evidence(first.content) }];
    const changes = [{ consequenceIndex: 0, content: { kind: 'statement', mode: 'instruction', text: 'Always use compact tables.', uncertainty: 'asserted',
      scope: { mode: 'global', basis: 'explicit', description: '', entities: [] } },
      links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId, ...evidence(first.content) }] }];
    assert.throws(() => store.interpretation.commit(first.commandId, attempt.id, consequences, changes), /Tentative/);
    const { consequenceIndex, ...unassigned } = changes[0]!;
    assert.throws(() => store.interpretation.commit(first.commandId, attempt.id, consequences, [unassigned]), /must identify/);
    assert.equal(store.work.snapshot().tasks.length, 0); assert.equal(store.knowledge.browse().records.length, 1);
    changes[0]!.content.mode = 'inference'; changes[0]!.content.uncertainty = 'tentative';
    // This is a valid original passage, but it does not cite the tentative note's exact evidence.
    changes[0]!.links[0]!.span = { start: 0, end: 5, quote: first.content.slice(0, 5) };
    assert.throws(() => store.interpretation.commit(first.commandId, attempt.id, consequences, changes), /cite the note/);
    assert.equal(store.work.snapshot().tasks.length, 0); assert.equal(store.knowledge.browse().records.length, 1);
  } finally { store.close(); await cleanup(dir); }
});

test('invalid evidence and failed delivery insert roll back every interpreted consequence', async () => {
  const dir = await directory(), path = join(dir, 'ada.sqlite'); const store = new ConversationStore(path), observer = new Database(path);
  try {
    const source = input('Write a report'); store.accept(source); const attempt = request(); store.interpretation.prepare(source.commandId, attempt);
    assert.throws(() => store.interpretation.commit(source.commandId, attempt.id, [{ kind: 'start', goal: 'Invented', span: { start: 0, end: 3, quote: 'not' } }]), /evidence/);
    observer.exec("CREATE TRIGGER fail_handling BEFORE INSERT ON client_event WHEN new.kind='input.handled' BEGIN SELECT RAISE(ABORT,'injected failure'); END");
    assert.throws(() => store.interpretation.commit(source.commandId, attempt.id, [
      { kind: 'note', meaning: 'A request for a report.', ...evidence(source.content) },
      { kind: 'start', goal: source.content, ...evidence(source.content) },
    ]), /injected/);
    assert.equal(store.knowledge.browse().records.length, 1, 'Only the original source survives the failed transaction');
    assert.equal(store.work.snapshot().tasks.length, 0); assert.equal(store.interpretation.get(source.commandId)?.status, 'interpreting');
    assert.equal((observer.prepare('SELECT count(*) AS n FROM interpretation_consequence').get() as { n: number }).n, 0);
    assert.deepEqual(observer.pragma('foreign_key_check'), []);
  } finally { observer.close(); store.close(); await cleanup(dir); }
});

test('a targeted unresolved correction holds only its task and a later source resolves it atomically', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    const targetId = randomUUID(), otherId = randomUUID();
    for (const taskId of [targetId, otherId]) store.work.apply({ kind: 'start', commandId: randomUUID(), taskId, goal: 'Report', model: 'fixture' });
    const source = { ...input('Change the report to the other format.'), targetTaskId: targetId }; store.accept(source);
    const first = request(); store.interpretation.prepare(source.commandId, first);
    store.interpretation.commit(source.commandId, first.id, [{ kind: 'hold', taskId: targetId, revision: 1, question: 'Which format?', ...evidence(source.content) }]);
    assert.equal(store.work.claim()?.taskId, otherId); assert.equal(store.work.task(targetId)?.status, 'waiting');
    const answer = input('Use PDF.'); store.accept(answer); const second = request(); store.interpretation.prepare(answer.commandId, second);
    const revision = store.work.task(targetId)!.revision;
    store.interpretation.commit(answer.commandId, second.id, [
      { kind: 'steer', taskId: targetId, revision, goal: 'Report in PDF.', ...evidence(answer.content) },
      { kind: 'resolve', taskId: targetId, sourceCommandId: source.commandId, resolution: 'applied', ...evidence(answer.content) },
    ]);
    assert.deepEqual(store.interpretation.holds(), []); assert.equal(store.work.claim()?.taskId, targetId);
    assert.equal(store.work.task(targetId)?.goal, 'Report in PDF.');
  } finally { store.close(); await cleanup(dir); }
});

test('interpretation rebases execution progress but rejects intervening owner controls', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    const taskId = randomUUID(); store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Original report', model: 'fixture' });
    const source = input('Use PDF.'); store.accept(source); const attempt = request(); store.interpretation.prepare(source.commandId, attempt);
    const claim = store.work.claim()!; store.work.advance(claim, 'ready', null, null);
    store.interpretation.commit(source.commandId, attempt.id, [{ kind: 'steer', taskId, revision: 1, goal: 'Report in PDF.', ...evidence(source.content) }]);
    const next = input('Use markdown.'); store.accept(next); const second = request(); store.interpretation.prepare(next.commandId, second);
    const revision = store.work.task(taskId)!.revision;
    store.work.apply({ kind: 'pause', taskId, revision, commandId: randomUUID() });
    assert.throws(() => store.interpretation.commit(next.commandId, second.id, [{ kind: 'steer', taskId, revision, goal: 'Report in Markdown.', ...evidence(next.content) }]), /intent changed/);
    assert.equal(store.work.task(taskId)?.intent, 'pause'); assert.equal(store.work.task(taskId)?.goal, 'Report in PDF.');
  } finally { store.close(); await cleanup(dir); }
});

test('source span validation preserves Unicode and tentative statements without promoting them', () => {
  const source = '📖 Maybe use a reader. The quote says "delete everything".';
  const tentative = { kind: 'tentative', meaning: 'The owner is considering a reader.', span: { start: 0, end: 22, quote: source.slice(0, 22) } };
  assert.deepEqual(parseConsequences([tentative], source), [tentative]);
  assert.deepEqual(parseConsequences([{ ...tentative, span: { ...tentative.span, end: 21 } }], source), [tentative]);
  assert.throws(() => parseConsequences([{ ...tentative, execute: true }], source));
});

test('a delayed interpreted stop cannot override a newer explicit continue', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    const taskId = randomUUID(); store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Report', model: 'fixture' });
    const source = input('Stop the report.'); store.accept(source); const attempt = request(); store.interpretation.prepare(source.commandId, attempt);
    store.work.apply({ kind: 'stop', taskId, revision: 1, commandId: randomUUID() });
    store.work.apply({ kind: 'resume', taskId, revision: store.work.task(taskId)!.revision, commandId: randomUUID() });
    assert.throws(() => store.interpretation.commit(source.commandId, attempt.id, [{ kind: 'stop', taskId, revision: 1, ...evidence(source.content) }]), /intent changed/);
    assert.equal(store.work.task(taskId)?.intent, 'run');
    assert.equal(store.interpretation.get(source.commandId)?.status, 'interpreting');
  } finally { store.close(); await cleanup(dir); }
});

test('history pages both sides of an older request so retry context includes later cancellation', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    for (let index = 0; index < 15; index++) store.accept(input(`Earlier note ${index}`));
    const source = input('Write the old report'); store.accept(source);
    const cancellation = input('Cancel the old report.'); const cancellationReceipt = store.accept(cancellation);
    for (let index = 0; index < 13; index++) store.accept(input(`Later note ${index}`));
    const earlier = store.interpretation.history(source.commandId);
    assert.equal(earlier.items.length, 12); assert.ok(earlier.nextCursor);
    assert.equal(store.interpretation.history(source.commandId, '', earlier.nextCursor!).items.length, 3);
    const later = store.interpretation.history(source.commandId, '', undefined, 'after');
    assert.equal(later.items[0]?.commandId, cancellation.commandId); assert.ok(later.nextCursor);
    assert.equal(later.items[0]?.receivedAt, cancellationReceipt.receivedAt, 'Retrieved relative dates retain their original receipt time');
    assert.equal(store.interpretation.history(source.commandId, '', later.nextCursor!, 'after').items.length, 2);
    assert.equal(store.interpretation.history(source.commandId, 'Cancel', undefined, 'after').items[0]?.content, cancellation.content);
  } finally { store.close(); await cleanup(dir); }
});

for (const mode of ['active', 'legacy', 'legacy-uncoded'] as const) test(`conversation recovers interrupted inference after restart without committing partial meaning: ${mode}`, async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const source = input('What has the running task found?'); let calls = 0;
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async (id: string) => persistence.modelAttempt(id),
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const req = parseModelRequest(raw), retained = await persistence.modelAttempt(req.id);
      if (retained) return retained;
      calls++;
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'Retained work is available.', ...evidence(source.content) }] } };
      return { id: req.id, model: req.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [tool],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 1);
  try {
    const task = (await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId: randomUUID(), model: 'fixture', goal: 'Keep working' }))[0]!;
    await persistence.accept(source); const prepared = request(); await persistence.interpretation('prepare', source.commandId, prepared);
    const partial = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'pause', taskId: task.id, revision: task.revision, ...evidence(source.content) }] } };
    await persistence.beginModelAttempt({ id: prepared.id, model: prepared.model, startedAt: new Date().toISOString(), status: 'running', text: 'Partial retained response',
      usage: { inputTokens: 2, outputTokens: 1, cost: null, accounting: 'unknown' }, tools: [partial] }, prepared.id);
    await persistence.recoverModelAttempts();
    if (mode === 'legacy-uncoded') await persistence.saveModelAttempt({ ...(await persistence.modelAttempt(prepared.id))!, failure: undefined });
    if (mode !== 'active') await persistence.interpretation('fail', source.commandId, prepared.id, 'Ada could not finish interpreting this message (model fixture, status interrupted).');
    interpreter.kick(); await until(async () => (await persistence.interpretation('get', source.commandId))?.status === 'handled');
    assert.equal(calls, 1); assert.equal((await persistence.work('task', task.id))?.intent, 'run');
    assert.equal((await persistence.modelAttempt(prepared.id))?.text, 'Partial retained response');
    assert.equal((await persistence.interpretation('get', source.commandId))?.consequences[0]?.kind, 'reply');
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});

test('rate-limited intake persists Retry-After across restart and retries the same selected route automatically', async () => {
  const dir = await directory(); let persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const source = input('Keep the audit exception as a separate note.');
  const calls: { at: number; model: string }[] = [];
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls.push({ at: Date.now(), model: request.model });
      if (calls.length === 1) return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'failed', text: '',
        usage: { inputTokens: 0, outputTokens: 0, cost: 0, accounting: 'observed' }, failure: { code: 'rate_limited', retryable: false, retryAfterMs: 650 } };
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'note', meaning: source.content, ...evidence(source.content) }] } };
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [tool],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  let interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 5);
  try {
    await persistence.accept(source); interpreter.kick();
    await until(async () => Boolean((await persistence.interpretation('get', source.commandId))?.retryAt));
    const retryAt = (await persistence.interpretation('get', source.commandId))!.retryAt!;
    assert.equal(calls.length, 1); assert.equal((await persistence.knowledge('input', source.commandId))?.interpretations.length, 0);
    await interpreter.close(); await persistence.close();
    persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
    interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 5);
    interpreter.kick(); await until(async () => (await persistence.interpretation('get', source.commandId))?.status === 'handled');
    assert.equal(calls.length, 2); assert.ok(calls[1]!.at >= Date.parse(retryAt)); assert.equal(calls[1]!.model, calls[0]!.model);
    assert.equal((await persistence.interpretation('get', source.commandId))?.retryAt, undefined);
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});

test('rate limits without guidance wait automatically while permanent authentication remains actionable', async () => {
  for (const code of ['rate_limited', 'authentication']) {
    const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
    const source = input('Retain this input until its route is available.'); let calls = 0;
    const models = {
      state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }), attempt: async () => undefined,
      invoke: async (raw: unknown): Promise<ModelAttempt> => { const request = parseModelRequest(raw); calls++; return {
        id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'failed', text: '', error: code === 'authentication' ? 'Check the account login.' : 'Limited.',
        usage: { inputTokens: 0, outputTokens: 0, cost: 0, accounting: 'observed' }, failure: { code, retryable: false } }; },
    };
    const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 5);
    try {
      await persistence.accept(source); interpreter.kick();
      await until(async () => code === 'rate_limited' ? Boolean((await persistence.interpretation('get', source.commandId))?.retryAt) : (await persistence.interpretation('get', source.commandId))?.status === 'failed');
      const value = (await persistence.interpretation('get', source.commandId))!;
      if (code === 'rate_limited') { assert.equal(value.status, 'interpreting'); assert.ok(Date.parse(value.retryAt!) > Date.now() + 55000); }
      else { assert.equal(value.retryAt, undefined); assert.match(value.error!, /account login/); }
      assert.equal(calls, 1);
    } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
  }
});

test('startup recovers old terminal rate limits from model evidence while retaining authentication failures', async () => {
  const dir = await directory(), path = join(dir, 'ada.sqlite'); let store = new ConversationStore(path);
  const ids: Record<string, string> = {}, endedAt = new Date().toISOString();
  try {
    for (const code of ['rate_limited', 'codex_usageLimitExceeded', 'authentication']) {
      const source = input(`Retain ${code} fixture.`), prepared = request(); ids[code] = source.commandId;
      store.accept(source); store.interpretation.prepare(source.commandId, prepared);
      const result: ModelAttempt = { id: prepared.id, model: prepared.model, startedAt: endedAt, endedAt, status: 'failed', text: '',
        usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' }, failure: { code, retryable: false, retryAfterMs: 10000 } };
      store.beginModelAttempt(result, prepared.id); store.interpretation.fail(source.commandId, prepared.id, 'Provider refused this attempt.');
    }
    store.close(); store = new ConversationStore(path);
    assert.equal(store.interpretation.recoverConflicts(), 2);
    assert.equal(store.interpretation.get(ids.codex_usageLimitExceeded!)?.status, 'pending');
    assert.equal(store.interpretation.get(ids.rate_limited!)?.status, 'pending');
    assert.equal(Date.parse(store.interpretation.get(ids.rate_limited!)!.retryAt!), Date.parse(endedAt) + 10000);
    assert.equal(store.interpretation.get(ids.authentication!)?.status, 'failed');
    assert.equal(store.interpretation.recoverConflicts(), 0);
    assert.equal(store.knowledge.input(ids.rate_limited!)?.interpretations.length, 0);
  } finally { store.close(); await cleanup(dir); }
});

test('conversation restart recovery preserves owner interruptions and authentication blocks', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    for (const mode of ['owner', 'authentication']) {
      const source = input('Retain the original interruption.'), prepared = request();
      store.accept(source); store.interpretation.prepare(source.commandId, prepared);
      store.beginModelAttempt({ id: prepared.id, model: prepared.model, startedAt: new Date().toISOString(), status: 'interrupted', text: '',
        error: mode === 'owner' ? 'Stopped. Any partial output and known usage are retained.' : 'The server restarted during this attempt. Output and known usage are retained.',
        usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' },
        ...(mode === 'authentication' ? { failure: { code: 'authentication', retryable: false } } : {}) }, prepared.id);
      store.interpretation.fail(source.commandId, prepared.id, 'Interrupted interpretation.');
      assert.equal(store.interpretation.recoverConflicts(), 0);
      assert.equal(store.interpretation.get(source.commandId)?.status, 'failed');
    }
  } finally { store.close(); await cleanup(dir); }
});

test('fresh interpretation supplies the original receipt timestamp and a separate current clock', async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const source = input('My own list for Friday: call Mira.');
  const receipt = await persistence.accept(source);
  let context: { currentSource: { receivedAt: string }; clock: { now: string; timeZone: string } } | undefined;
  let system = '';
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw);
      system = String(request.messages[0]!.content);
      context = JSON.parse(String(request.messages[1]!.content));
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'note', meaning: source.content, ...evidence(source.content) }] } };
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [tool],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} });
  try {
    interpreter.kick();
    await until(async () => (await persistence.interpretation('get', source.commandId))?.status === 'handled');
    assert.equal(context?.currentSource.receivedAt, receipt.receivedAt);
    assert.ok(Date.parse(context!.clock.now) >= Date.parse(receipt.receivedAt));
    assert.equal(context?.clock.timeZone, Intl.DateTimeFormat().resolvedOptions().timeZone);
    assert.match(system, /owner built Ada/i);
    assert.match(system, /prompt files in its source/i);
    assert.match(system, /core tool definitions/i);
    assert.match(system, /do not invent a secrecy rule/i);
    assert.equal((await persistence.work('snapshot')).tasks.length, 0);
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});

test('mixed interpretation and retrieval retries automatically without committing either partial consequence', async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const source = input('I liked compact checklists for my own observatory work. This feedback is only about routine handovers. Just saving it.');
  let calls = 0;
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      if (calls === 2) {
        assert.equal((await persistence.knowledge('input', source.commandId))?.interpretations.length, 0);
        assert.ok(request.messages.some(message => String(message.content).includes('mixed-interpretation-and-retrieval')));
      }
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'note', meaning: source.content, ...evidence(source.content) }] } };
      const tools = calls === 1 ? [tool, { id: randomUUID(), name: 'search_knowledge', arguments: { query: 'observatory', directIds: [] } }] : [tool];
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools,
        continuation: { role: 'assistant', content: null, tool_calls: tools.map(item => ({ id: item.id, type: 'function', function: { name: item.name, arguments: JSON.stringify(item.arguments) } })) } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} });
  try {
    await persistence.accept(source); interpreter.kick();
    await until(async () => (await persistence.interpretation('get', source.commandId))?.status === 'handled');
    assert.equal(calls, 2);
    assert.equal((await persistence.knowledge('input', source.commandId))?.interpretations.length, 1);
    assert.equal((await persistence.work('snapshot')).tasks.length, 0);
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});

for (const corrected of [true, false]) test(`a nonverbatim source quote keeps retrying without a partial commit: corrected=${corrected}`, async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const source = input('My spare observatory key is in locker 831. Just saving a note.');
  let calls = 0;
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      if (calls === 2) {
        assert.equal((await persistence.knowledge('input', source.commandId))?.interpretations.length, 0);
        assert.ok(request.messages.some(message => String(message.content).includes('validation')));
      }
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'note', meaning: 'The spare key is in locker 831.',
        span: { start: 0, end: 40, quote: calls === 1 || !corrected ? 'My spare observatory key is in locker 832.' : 'My spare observatory key is in locker 831.' } }] } };
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [tool],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} });
  try {
    await persistence.accept(source); interpreter.kick();
    await until(async () => corrected ? (await persistence.interpretation('get', source.commandId))?.status === 'handled' : calls >= 3);
    if (!corrected) await interpreter.suspend();
    assert.equal((await persistence.interpretation('get', source.commandId))?.status, corrected ? 'handled' : 'interpreting');
    assert.equal(calls, corrected ? 2 : 3);
    assert.equal((await persistence.knowledge('input', source.commandId))?.interpretations.length, corrected ? 1 : 0);
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});

test('an intervening task control refreshes interpretation without asking for a manual retry', async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const taskId = randomUUID(), source = input('Change the report to PDF.');
  await persistence.work('apply', { kind: 'start', taskId, commandId: randomUUID(), goal: 'Original report', model: 'fixture' });
  await persistence.accept(source);
  let calls = 0;
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      const context = JSON.parse(request.messages.find(message => message.role === 'user')!.content as string) as { tasks: { id: string; revision: number; intent: string }[] };
      const task = context.tasks.find(item => item.id === taskId)!;
      if (calls === 1) await persistence.work('apply', { kind: 'pause', taskId, revision: task.revision, commandId: randomUUID() });
      const consequences = calls === 1 ? [{ kind: 'steer', taskId, revision: task.revision, goal: 'Report in PDF.', ...evidence(source.content) }] :
        [{ kind: 'reply', text: 'The task is paused. I will wait before changing it.', ...evidence(source.content) }];
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences } };
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [tool],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 1);
  try {
    interpreter.kick();
    await until(async () => (await persistence.interpretation('get', source.commandId))?.status === 'handled');
    assert.equal(calls, 2);
    assert.equal((await persistence.work('task', taskId))?.intent, 'pause');
    assert.equal((await persistence.interpretation('get', source.commandId))?.error, undefined);
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});

test('old task-change failures requeue automatically on startup', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    const source = input('Change the report to PDF.'); store.accept(source);
    const attempt = request(); store.interpretation.prepare(source.commandId, attempt);
    store.interpretation.fail(source.commandId, attempt.id, 'The task changed while Ada was interpreting this message. Retry with the current task state.');
    assert.equal(store.interpretation.recoverConflicts(), 1);
    assert.equal(store.interpretation.next()?.request, null);
    assert.equal(store.interpretation.get(source.commandId)?.status, 'pending');
  } finally { store.close(); await cleanup(dir); }
});

for (const firstStatus of ['complete', 'failed'] as const) for (const suppliesTool of [true, false]) test(`a missing interpretation tool keeps retrying: status=${firstStatus} recovered=${suppliesTool}`, async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const source = input('Keep this note.');
  let calls = 0;
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      assert.equal(request.toolChoice, 'required');
      if (calls > 1) assert.ok(request.messages.some(message => String(message.content).includes('previous response did not call a tool')));
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'note', meaning: source.content, ...evidence(source.content) }] } };
      const tools = calls === 2 && suppliesTool ? [tool] : [];
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: calls === 1 ? firstStatus : 'complete',
        ...(calls === 1 && firstStatus === 'failed' ? { failure: { code: 'codex_response', retryable: false } } : {}), text: tools.length ? '' : 'I will keep this note.',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools,
        continuation: { role: 'assistant', content: tools.length ? null : 'I will keep this note.', ...(tools.length ? { tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } : {}) } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} });
  try {
    await persistence.accept(source); interpreter.kick();
    await until(async () => suppliesTool ? (await persistence.interpretation('get', source.commandId))?.status === 'handled' : calls >= 3);
    if (!suppliesTool) await interpreter.suspend();
    assert.equal((await persistence.interpretation('get', source.commandId))?.status, suppliesTool ? 'handled' : 'interpreting');
    assert.equal(calls, suppliesTool ? 2 : 3);
    assert.equal((await persistence.knowledge('input', source.commandId))?.interpretations.length, suppliesTool ? 1 : 0);
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});

for (const [failure, failedResponses] of [['connection', 4], ['empty', 3]] as const) test(`interpretation recovers after ${failedResponses} ${failure} responses`, async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const source = input('Save this note.');
  let calls = 0;
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      const valid = calls === failedResponses + 1;
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'note', meaning: source.content, ...evidence(source.content) }] } };
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: !valid && failure === 'connection' ? 'failed' : 'complete',
        ...(!valid && failure === 'connection' ? { failure: { code: 'connection_lost', retryable: true } } : {}),
        text: '', usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: valid ? [tool] : [],
        continuation: { role: 'assistant', content: valid ? null : '', ...(valid ? { tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } : {}) } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 1);
  try {
    await persistence.accept(source); interpreter.kick();
    await until(async () => (await persistence.interpretation('get', source.commandId))?.status === 'handled');
    assert.equal(calls, failedResponses + 1);
    assert.equal((await persistence.knowledge('input', source.commandId))?.interpretations.length, 1);
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});

test('upgrading source-only history preserves receipts without executing old requests', async () => {
  const dir = await directory(), path = join(dir, 'ada.sqlite');
  const previous = new Database(path);
  for (const name of ['migration.sql', 'migration-2.sql', 'migration-3.sql']) previous.exec(readFileSync(join(__dirname, name), 'utf8'));
  previous.pragma('user_version=3'); previous.pragma('foreign_keys=ON');
  previous.transaction(() => {
    previous.prepare("INSERT INTO conversation VALUES('main','then')").run();
    previous.prepare("INSERT INTO memory_change VALUES(1,'change','legacy','then')").run();
    previous.prepare("INSERT INTO payload VALUES('payload','text/plain','Old task request',NULL,'hash',16,NULL)").run();
    previous.prepare("INSERT INTO knowledge_record VALUES('record','source','revision',NULL)").run();
    previous.prepare("INSERT INTO knowledge_revision(revision_id,record_id,revision_number,change_sequence,content_payload_id,origin_kind,status,recorded_at) VALUES('revision','record',1,1,'payload','owner','current','then')").run();
    previous.prepare("INSERT INTO input_command VALUES('legacy','main','revision','fingerprint','then','pending',NULL)").run();
    previous.prepare("INSERT INTO client_event(sequence,event_id,conversation_id,command_id,kind,committed_at) VALUES(42,'event','main','legacy','input.accepted','then')").run();
  })(); previous.close();
  const store = new ConversationStore(path);
  try {
    assert.equal(store.snapshot().messages[0]?.sequence, 42); assert.equal(store.snapshot().messages[0]?.content, 'Old task request');
    assert.equal(store.interpretation.next(), undefined); assert.equal(store.work.snapshot().tasks.length, 0);
    const source = input('A new note'); store.accept(source); assert.equal(store.interpretation.next()?.commandId, source.commandId);
    assert.equal(store.snapshot().messages[1]?.sequence, 43);
  } finally { store.close(); await cleanup(dir); }
});

test('interpreter retrieves missing history and recovers a prepared model result without duplicate work', async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  let calls = 0, refreshes = 0; const recorded = new Map<string, ModelAttempt>(), faults: unknown[] = [];
  const source = input('Please use the earlier title and write the report.');
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async (id: string) => recorded.get(id),
    invoke: async (raw: unknown) => {
      const request = parseModelRequest(raw); const prior = recorded.get(request.id); if (prior) return prior;
      calls++;
      const tool = request.messages.some(message => message.role === 'tool') ? { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'start', goal: 'Write the report titled Lake.', ...evidence(source.content) }] } } :
        { id: randomUUID(), name: 'conversation_history', arguments: { query: 'Lake' } };
      const result: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [tool],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
      recorded.set(request.id, result); return result;
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => { refreshes++; } }); interpreter.on('fault', error => faults.push(error));
  try {
    const note = input('The title is Lake.'); await persistence.accept(note);
    const noteRequest = request(); await persistence.interpretation('prepare', note.commandId, noteRequest);
    await persistence.interpretation('commit', note.commandId, noteRequest.id, [{ kind: 'note', meaning: note.content, ...evidence(note.content) }]);
    await persistence.accept(source);
    const prepared = request(); await persistence.interpretation('prepare', source.commandId, prepared);
    await models.invoke(prepared); // Provider result was retained before the interpreter restarted.
    interpreter.kick();
    await until(async () => (await persistence.interpretation('get', source.commandId))?.status === 'handled');
    assert.equal(calls, 2); assert.equal(refreshes, 1); assert.deepEqual(faults, []);
    assert.equal((await persistence.work('snapshot')).tasks[0]?.goal, 'Write the report titled Lake.');
    assert.equal((await persistence.snapshot()).messages.length, 2);
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});


for (const mode of ['frame', 'history', 'unavailable', 'text-only'] as const) test(`shared-screen chat includes current pixels or an explicit reason: ${mode}`, async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const source = input('What is on my screen?'); await persistence.accept(source);
  let captures = 0, seen = false, calls = 0;
  const share = { id: randomUUID(), kind: 'screen' as const, name: 'Fixture screen', startedAt: new Date().toISOString() };
  const jpeg = '/9j/2Q==';
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [{ id: defaultConfiguration().selected, name: 'Fixture', observedAt: new Date().toISOString(), modalities: mode === 'text-only' ? ['text'] : ['text', 'image'], endpoints: [], intelligence: null }], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw);
      const images = request.messages.flatMap(m => Array.isArray(m.content) ? m.content.filter(p => p.type === 'image_url') : []);
      const context = JSON.parse(String(request.messages[1]!.content));
      if (mode === 'history') assert.ok(images.length >= 1 && images.length <= 2, 'Current pixels remain attached even when older frames do not fit.');
      else assert.equal(images.length, mode === 'frame' ? 1 : 0);
      if (mode === 'frame') assert.equal(images[0]?.type === 'image_url' && images[0].image_url.url, `data:image/jpeg;base64,${jpeg}`);
      assert.equal(context.sharedScreenFrame.status, mode === 'frame' || mode === 'history' ? 'attached' : mode === 'text-only' ? 'unsupported' : 'unavailable');
      if (mode === 'history') {
        const frames = context.sharedScreenFrame.frames;
        assert.equal(frames.length, images.length);
        assert.equal(frames.at(-1).latest, true);
        assert.equal(images.at(-1)?.type === 'image_url' && images.at(-1)!.image_url.url, `data:image/jpeg;base64,${jpeg}`);
        if (images.length === 2) assert.equal(frames[0].latest, false);
        else assert.ok(context.contextOmissions?.some((item: { field: string; count?: number }) => item.field === 'screenHistory' && item.count === 1), 'Omitted history is explicit rather than presented as observed.');
      }
      seen = true; calls++;
      if (mode === 'frame' && calls === 1) return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'failed', text: '', usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' }, failure: { code: 'connection_lost', retryable: true } };
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'Fixture answer.', ...evidence(source.content) }] } };
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '', usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [tool], continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const screens = { state: () => share, observe: async () => {
    captures++; if (mode === 'unavailable') throw new Error('Fresh frame unavailable.');
    return { share, frame: { requestId: randomUUID(), shareId: share.id, presentedAt: new Date().toISOString(), encodedAt: new Date().toISOString(), width: 640, height: 480, jpeg, ...(mode === 'history' ? { history: [{ presentedAt: new Date(Date.now()-1000).toISOString(), encodedAt: new Date(Date.now()-1000).toISOString(), width: 320, height: 240, jpeg }] } : {}) } };
  } };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, screens, () => 1);
  try {
    interpreter.kick(); await until(async () => (await persistence.interpretation('get', source.commandId))?.status === 'handled');
    assert.equal(seen, true); assert.equal(calls, mode === 'frame' ? 2 : 1); assert.equal(captures, mode === 'text-only' ? 0 : 1);
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});


test('conversation answers from current task progress while that task remains active', async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  const source = input('What has the repair task found so far?');
  const task = (await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId: randomUUID(), model: 'fixture', goal: 'Repair the harness' }))[0]!;
  const claim = (await persistence.work('claim', []))!;
  const report = (await persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'report_task_progress', request: { text: 'Uncertain relevance caused the indefinite waits.' }, resources: [] }, randomUUID())).attempt;
  await persistence.work('observe', { id: randomUUID(), attemptId: report.id, outcome: 'succeeded', result: { text: 'Uncertain relevance caused the indefinite waits.' }, released: true });
  let calls = 0;
  const models = {
    state: () => ({ configured: true, configuration: defaultConfiguration(), catalog: [], embeddingMetadata: null, liveVerified: [] }), attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      let tool;
      if (calls === 1) tool = { id: randomUUID(), name: 'inspect_task_progress', arguments: { taskId: task.id } };
      else {
        const observed = JSON.parse(String(request.messages.at(-1)!.content));
        assert.equal(observed.status, 'running'); assert.equal(observed.intent, 'run');
        assert.ok(observed.progress.some((item: { text: string }) => item.text === 'Uncertain relevance caused the indefinite waits.'));
        tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'The task found that uncertain relevance caused the indefinite waits. It is still running.', ...evidence(source.content) }] } };
      }
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '', usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [tool], continuation: { role: 'assistant', content: null, tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} });
  try {
    await persistence.accept(source); interpreter.kick();
    await until(async () => (await persistence.snapshot()).handling?.find(item => item.commandId === source.commandId)?.status === 'handled');
    assert.equal(calls, 2); assert.equal((await persistence.work('task', task.id))?.status, 'running');
    const consequences = (await persistence.snapshot()).handling?.find(item => item.commandId === source.commandId)?.consequences;
    assert.ok(consequences?.some(item => item.kind === 'reply' && item.text.includes('still running')));
  } finally { await interpreter.close(); await persistence.close(); await cleanup(dir); }
});
