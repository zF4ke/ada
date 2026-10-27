import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { AdaptiveRecall, usesLocalConversationContext } from '../apps/server/src/knowledge/recall.ts';
import type { Persistence } from '../apps/server/src/persistence.ts';
import type { KnowledgeChange, KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';
import type { RetrievalQuery, RecallRef } from '../packages/protocol/src/retrieval.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';

const signal = () => new AbortController().signal;
const ref = ({ recordId, revisionId }: RecallRef) => ({ recordId, revisionId });
const scope = { mode: 'contextual', basis: 'inferred', description: 'This project only.', entities: [] } as const;
const batch = (changes: KnowledgeChange[]) => ({ id: randomUUID(), causeId: randomUUID(), changes });
async function fixture(run: (store: ConversationStore, recall: AdaptiveRecall, adapter: Pick<Persistence, 'search' | 'recall'>, path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'Ada recall ')), store = new ConversationStore(join(dir, 'ada.sqlite'));
  const adapter = {
    search: async (method: keyof ConversationStore['search'], ...args: unknown[]) => Reflect.apply(store.search[method], store.search, args),
    recall: async (method: keyof ConversationStore['recall'], ...args: unknown[]) => Reflect.apply(store.recall[method], store.recall, args),
  } as Pick<Persistence, 'search' | 'recall'>;
  try { await run(store, new AdaptiveRecall(adapter), adapter, join(dir, 'ada.sqlite')); }
  finally {
    store.close(); assert.equal(dirname(resolve(dir)), resolve(tmpdir())); assert.ok(basename(dir).startsWith('Ada recall '));
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
function source(store: ConversationStore, text: string, occurredAt = '2020-01-01T12:00:00Z') {
  return store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text, occurredAt } });
}
function statement(original: KnowledgeRevision, text: string, extra: KnowledgeChange['links'] = []): KnowledgeChange {
  return { recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { kind: 'statement', mode: 'preference', text, uncertainty: 'asserted', scope: { ...scope, entities: [] } },
    links: [{ role: 'derived_from', ...ref(original) }, ...extra] };
}
function withheldInstruction(store: ConversationStore) {
  const text = 'Use serif typography in the workshop.', original = source(store, text);
  const instruction = store.knowledge.commit(batch([{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { kind: 'statement', mode: 'instruction', text, uncertainty: 'asserted', scope: { ...scope, entities: [] } },
    links: [{ role: 'derived_from', ...ref(original), span: { start: 0, end: text.length, quote: text } }] }]))[0]!;
  const qualification = source(store, 'Tablet typography is an exception. ' + 'Exact relevant qualification. '.repeat(1000));
  store.knowledge.commit(batch([statement(qualification, 'Use sans-serif on the workshop tablet only.', [{ role: 'qualifies', ...ref(instruction) }])]));
  return instruction;
}
function reviseInstruction(store: ConversationStore, instruction: KnowledgeRevision, mode: 'instruction' | 'preference') {
  const text = 'Use monospace typography in the workshop.', changed = source(store, text);
  store.knowledge.commit(batch([{ recordId: instruction.recordId, revisionId: randomUUID(), baseRevisionId: instruction.revisionId,
    content: { kind: 'statement', mode, text, uncertainty: 'asserted', scope: { ...scope, entities: [] } },
    links: [{ role: 'derived_from', ...ref(changed), span: { start: 0, end: text.length, quote: text } }] }]));
}

test('batched facets recover old multi-session evidence, alternative names and contextual corrections', async () => fixture(async (store, recall) => {
  const original = source(store, 'For Mistral I prefer a dark reader and quiet notifications.');
  const first = store.knowledge.commit(batch([statement(original, 'Mistral uses a dark reader.')]))[0]!;
  const alias = source(store, 'Mistral is now called Skylark.');
  const current = source(store, 'For Skylark on the tablet I now prefer a light reader. The desktop remains dark.', '2026-10-01T12:00:00Z');
  const correction = store.knowledge.commit(batch([statement(current, 'Skylark tablet reader is light; desktop remains dark.', [{ role: 'qualifies', ...ref(first) }])]))[0]!;
  const other = source(store, 'Skylark sync should retain offline notes and reconcile on reconnect.');
  const result = await recall.prepare({ question: 'Which changes have I asked for in Skylark?', scope: {}, facets: [
    { id: 'reader', query: 'Skylark reader', aliases: ['Mistral reader'] }, { id: 'sync', query: 'Skylark offline sync' }, { id: 'identity', query: 'Mistral Skylark called' },
  ] }, signal());
  const found = new Set(result.recall!.evidence.map(item => item.recordId));
  for (const expected of [original, first, alias, current, correction, other]) assert.ok(found.has(expected.recordId), expected.recordId);
  assert.equal(result.recall!.facets.length, 3); assert.equal(result.recall!.spent.rounds, 1);
  assert.equal(result.recall!.coverage.exhaustive, false);
  assert.equal(result.recall!.evidence.find(item => item.recordId === original.recordId)!.occurredAt, '2020-01-01T12:00:00Z');
  assert.ok(result.recall!.evidence.some(item => item.requiredBy.includes(first.recordId)));
  assert.ok(result.recall!.facets.every(item => item.status === 'unresolved'), 'Ranking cannot declare a facet supported.');
}));

test('capture windows find older Portuguese commitments without semantic search and retain later corrections', async () => fixture(async (store, recall, _adapter, path) => {
  const original = source(store, 'Na sexta tenho de entregar a maquete ao atelier antes das 17h.', '2026-10-02T08:00:00Z');
  const plan = store.knowledge.commit(batch([statement(original, 'O dono deve entregar a maquete na sexta-feira, 30 de outubro, antes das 17h.')]))[0]!;
  for (let index = 0; index < 40; index++) source(store, `Unrelated discussion of garden sensor ${index}.`, '2026-10-20T10:00:00Z');
  const completed = source(store, 'Já entreguei a maquete. Não está pendente.', '2026-10-26T12:00:00Z');
  const correction = store.knowledge.commit(batch([statement(completed, 'A entrega da maquete foi concluída.', [{ role: 'qualifies', ...ref(plan) }])]))[0]!;
  const db = new Database(path);
  try {
    db.prepare('UPDATE knowledge_revision SET recorded_at=? WHERE record_id IN (?,?)').run('2026-10-02T08:00:00.000Z', original.recordId, plan.recordId);
    db.prepare('UPDATE knowledge_revision SET recorded_at=? WHERE record_id IN (?,?)').run('2026-10-26T12:00:00.000Z', completed.recordId, correction.recordId);
  } finally { db.close(); }
  const result = await recall.prepare({ question: 'What must I do on Friday?', scope: {}, facets: [
    { id: 'earlier-notes', query: '', capturedAfter: '2026-10-02T00:00:00Z', capturedBefore: '2026-10-03T00:00:00Z' },
    { id: 'commitments', query: 'entregar maquete', aliases: ['atelier sexta'] },
  ] }, signal());
  const ids = new Set(result.recall!.evidence.map(item => item.recordId));
  for (const item of [original, plan, completed, correction]) assert.ok(ids.has(item.recordId), 'The note and later completion must be available together.');
  assert.equal(result.recall!.coverage.embedded, 0);
  assert.equal(result.recall!.facets[0]!.capturedAfter, '2026-10-02T00:00:00Z');
  assert.ok(result.recall!.evidence.find(item => item.recordId === correction.recordId)!.requiredBy.includes(plan.recordId));
  await assert.rejects(recall.prepare({ question: 'Invalid range', scope: {}, facets: [{ id: 'bad', query: '', capturedAfter: 'bad' }] }, signal()), /capture-time/);
  await assert.rejects(recall.prepare({ question: 'Reversed range', scope: {}, facets: [{ id: 'bad', query: '', capturedAfter: '2026-10-03', capturedBefore: '2026-10-02' }] }, signal()), /positive duration/);
}));

test('receipts distinguish retrieval, inspection and actor-declared use and reject foreign evidence', async () => fixture(async (store, recall) => {
  const original = source(store, 'The Lisbon fixture key is violet.');
  const result = await recall.prepare({ question: 'Lisbon fixture key', scope: {} }, signal());
  assert.equal(result.recall!.evidence[0]!.state, 'retrieved');
  store.recall.inspected({}, [ref(original)]);
  assert.equal(store.recall.inspect(result.recall!.id)!.evidence.find(item => item.recordId === original.recordId)!.state, 'inspected');
  assert.throws(() => store.recall.mark({}, { receiptId: result.recall!.id, used: [{ recordId: randomUUID(), revisionId: randomUUID() }] }), /exact retrieved/);
  const used = store.recall.mark({}, { receiptId: result.recall!.id, used: [ref(original)], facets: [{ id: 'question', status: 'supported', evidence: [ref(original)] }] });
  assert.equal(used.coverage.used, 1); assert.equal(used.facets[0]!.status, 'supported');
}));

test('new qualifications invalidate relevant recall while unrelated evidence leaves it current', async () => fixture(async (store, recall) => {
  const original = source(store, 'The workshop default is a dark reader.');
  const initial = store.knowledge.commit(batch([statement(original, 'The workshop reader is dark.')]))[0]!;
  const result = await recall.prepare({ question: 'workshop dark reader', scope: {} }, signal());
  source(store, 'The independent greenhouse has a new watering schedule.');
  assert.equal(store.recall.inspect(result.recall!.id)!.freshness, 'current');
  const exception = source(store, 'For the workshop tablet only, use light mode.');
  const changed = store.knowledge.commit(batch([statement(exception, 'The workshop tablet uses light mode only.', [{ role: 'qualifies', ...ref(initial) }])]))[0]!;
  const stale = store.recall.inspect(result.recall!.id)!;
  assert.equal(stale.freshness, 'changed'); assert.ok(stale.gaps.some(gap => gap.references?.some(item => item.recordId === changed.recordId)));
  assert.throws(() => store.recall.answer({}, { receiptId: stale.id, used: [ref(initial)] }), /changed/);
  const refreshed = await recall.expand(stale, [{ id: 'tablet', query: 'workshop tablet light mode', directIds: [initial.recordId] }], signal());
  assert.equal(refreshed.recall!.freshness, 'current'); assert.ok(refreshed.recall!.evidence.some(item => item.recordId === changed.recordId));
}));

test('deleted sources erase receipts and briefs and never return through a cached projection', async () => fixture(async (store, recall) => {
  const original = source(store, 'The removable secret phrase is indigo lantern.');
  const result = await recall.prepare({ question: 'indigo lantern', scope: {} }, signal());
  const passage = result.candidates.find(item => item.record.recordId === original.recordId)!.passages![0]!;
  store.recall.maintainBrief('lantern', [ref(original)], [passage], []);
  const plan = store.deletionPlan([original.recordId]);
  store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
  assert.equal(store.recall.inspect(result.recall!.id), undefined); assert.equal(store.recall.briefs('lantern').length, 0);
  const next = await recall.prepare({ question: 'indigo lantern', scope: {} }, signal());
  assert.equal(next.recall!.evidence.length, 0); assert.ok(next.recall!.gaps.some(gap => gap.kind === 'not-found'));
}));

test('budgets retain required obligations and do not offer a claim without its omitted correction', async () => fixture(async (store, recall) => {
  const original = source(store, 'The typography fixture prefers serif text.');
  const initial = store.knowledge.commit(batch([statement(original, 'Typography uses serif text.')]))[0]!;
  const correctionSource = source(store, 'Tablet typography uses sans-serif. ' + 'Exact relevant qualification. '.repeat(1000));
  store.knowledge.commit(batch([statement(correctionSource, 'Tablet typography is an exception.', [{ role: 'qualifies', ...ref(initial) }])]));
  const result = await recall.prepare({ question: 'typography', scope: {}, budget: { maximumInputTokens: 600, maximumQueries: 1, maximumRounds: 1 } }, signal());
  assert.equal(result.recall!.stopReason, 'budget'); assert.ok(result.recall!.gaps.some(gap => gap.kind === 'required-evidence'));
  assert.ok(!result.candidates.some(item => item.record.recordId === initial.recordId));
  const expanded = await recall.expand(result.recall!, [{ id: 'more', query: 'typography tablet' }], signal());
  assert.equal(expanded.recall!.spent.queries, 1); assert.equal(expanded.recall!.stopReason, 'budget');
}));

for (const change of ['instruction', 'preference', 'erase'] as const) test(`withheld instructions remain exact obligations and invalidate on ${change}`, async () => fixture(async (store, recall) => {
  const instruction = withheldInstruction(store);
  const commandId = randomUUID(), content = 'Hello.';
  store.accept({ version: 1, commandId, conversationId: 'main', content });
  const request = { question: content, scope: { commandId }, budget: { maximumInputTokens: 600, maximumQueries: 1, maximumRounds: 1 } };
  const first = await recall.prepare(request, signal()), cached = await recall.prepare(request, signal());
  for (const result of [first, cached]) {
    assert.equal(result.recall!.freshness, 'current');
    assert.equal(result.recall!.stopReason, 'budget');
    assert.ok(!result.recall!.evidence.some(item => item.recordId === instruction.recordId));
    assert.ok(result.recall!.gaps.some(gap => gap.kind === 'required-evidence' && gap.references?.some(item => item.recordId === instruction.recordId && item.revisionId === instruction.revisionId)));
  }
  const attempt = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content }], tools: [] });
  store.interpretation.prepare(commandId, attempt);
  const handled = store.interpretation.commit(commandId, attempt.id, [{ kind: 'reply', text: 'Hello.', span: { start: 0, end: content.length, quote: content } }]);
  assert.equal(handled.status, 'handled'); assert.equal(handled.consequences.length, 1);
  if (change === 'erase') {
    const plan = store.deletionPlan([instruction.recordId]);
    store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    assert.equal(store.recall.inspect(cached.recall!.id), undefined);
    assert.throws(() => store.recall.mark({ commandId }, { receiptId: cached.recall!.id, used: [] }), /Unknown recall receipt/);
    return;
  }
  reviseInstruction(store, instruction, change);
  assert.equal(store.recall.inspect(cached.recall!.id)!.freshness, 'changed');
  assert.throws(() => store.recall.answer({ commandId }), /changed/);
}));

for (const change of ['preference', 'erase'] as const) test(`a known unread instruction changed before receipt save is ${change === 'erase' ? 'erased' : 'stale'}`, async () => fixture(async (store, _recall, adapter) => {
  const instruction = withheldInstruction(store);
  const racing = { ...adapter, recall: async (method: Parameters<typeof adapter.recall>[0], ...args: unknown[]) => {
    if (method === 'save') {
      if (change === 'erase') { const plan = store.deletionPlan([instruction.recordId]); store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint); }
      else reviseInstruction(store, instruction, 'preference');
    }
    return Reflect.apply(adapter.recall, adapter, [method, ...args]);
  } } as Pick<Persistence, 'search' | 'recall'>;
  const result = await new AdaptiveRecall(racing).prepare({ question: 'Hello.', scope: {}, budget: { maximumInputTokens: 600, maximumQueries: 1, maximumRounds: 1 } }, signal());
  assert.equal(result.recall!.freshness, change === 'erase' ? 'erased' : 'changed');
  assert.throws(() => store.recall.answer({}), /changed/);
}));

test('an unavailable requested reference stays an explicit gap without claiming it changed after retrieval', async () => fixture(async (store, recall) => {
  const unavailable = { recordId: randomUUID(), revisionId: randomUUID() };
  const result = await recall.prepare({ question: 'Unavailable fixture reference.', scope: {}, existing: [unavailable] }, signal());
  assert.equal(result.recall!.freshness, 'current');
  assert.ok(result.recall!.gaps.some(gap => gap.kind === 'required-evidence' && gap.references?.some(item => item.recordId === unavailable.recordId)));
  assert.doesNotThrow(() => store.recall.answer({}));
}));

test('missing semantic access remains a visible gap and a later recovered query can retrieve evidence', async () => fixture(async (store, _recall, adapter) => {
  const original = source(store, 'The lexical fallback fixture uses cobalt.');
  let unavailable = true, calls = 0;
  const semantic = { query: async (query: RetrievalQuery) => { calls++; return unavailable ? { ...query, semanticError: 'Temporary transport outage.' } : query; } };
  const recall = new AdaptiveRecall(adapter, semantic);
  const first = await recall.prepare({ question: 'lexical fallback cobalt', scope: {} }, signal());
  assert.ok(first.recall!.evidence.some(item => item.recordId === original.recordId)); assert.ok(first.recall!.gaps.some(gap => gap.kind === 'semantic-unavailable'));
  unavailable = false;
  const next = await recall.expand(first.recall!, [{ id: 'recovered', query: 'lexical fallback cobalt' }], signal());
  assert.equal(calls, 2); assert.ok(!next.recall!.gaps.some(gap => gap.kind === 'semantic-unavailable'));
}));

test('topic briefs are bounded navigation with revision dependencies and direct search survives stale briefs', async () => fixture(async (store, recall) => {
  const original = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Navigation fixture has blue pages.', external: { namespace: 'recall-test', id: 'navigation' } } });
  const result = await recall.prepare({ question: 'navigation fixture', scope: {} }, signal());
  store.recall.maintainBrief('navigation', [ref(original)], result.candidates[0]!.passages!, ['No tablet preference is established.']);
  const current = await recall.prepare({ question: 'navigation fixture', scope: {}, topic: 'navigation', useBriefs: true }, signal());
  assert.equal(current.recall!.briefIds!.length, 1);
  const revised = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), baseRevisionId: original.revisionId,
    source: { kind: 'source', origin: 'import', text: 'Navigation fixture now has amber pages.', external: { namespace: 'recall-test', id: 'navigation' } } });
  assert.equal(store.recall.briefs('navigation')[0]!.freshness, 'changed'); assert.equal(store.recall.briefs('navigation')[0]!.passages.length, 0);
  const fresh = await recall.prepare({ question: 'navigation amber', scope: {}, topic: 'navigation', useBriefs: true }, signal());
  assert.equal(fresh.recall!.briefIds, undefined); assert.ok(fresh.recall!.evidence.some(item => item.revisionId === revised.revisionId));
}));

test('a retained question cannot answer itself and local acknowledgments keep all lookup tools available', async () => fixture(async (store, recall) => {
  const commandId = randomUUID();
  store.accept({ version: 1, conversationId: 'main', commandId, content: 'What is the nonexistent cerulean code?' });
  const result = await recall.prepare({ question: 'nonexistent cerulean code', scope: { commandId } }, signal());
  assert.equal(result.recall!.evidence.length, 0); assert.equal(result.recall!.facets[0]!.status, 'not-found');
  assert.equal(usesLocalConversationContext('Thanks!', true), true); assert.equal(usesLocalConversationContext('Thanks, what did I say last year?', true), false);
  assert.equal(usesLocalConversationContext('Yes', false), false);
}));

test('a hung semantic request obeys the recall deadline while owner cancellation remains cancellation', async () => fixture(async (_store, _recall, adapter) => {
  let cancelled = 0;
  const semantic = { query: async (_query: RetrievalQuery, signal: AbortSignal): Promise<RetrievalQuery> => new Promise((_, reject) => {
    signal.addEventListener('abort', () => { cancelled++; reject(signal.reason); }, { once: true });
  }) };
  const recall = new AdaptiveRecall(adapter, semantic), started = Date.now();
  const timed = await recall.prepare({ question: 'hung lookup fixture', scope: {}, budget: { maximumElapsedMs: 40 } }, signal());
  assert.equal(timed.recall!.stopReason, 'budget'); assert.equal(cancelled, 1); assert.ok(Date.now() - started < 1000);
  assert.ok(timed.recall!.gaps.some(gap => /deadline/.test(gap.message))); assert.equal(timed.recall!.spent.queries, 1);
  const owner = new AbortController();
  const stopped = recall.prepare({ question: 'owner cancelled fixture', scope: {} }, owner.signal);
  const rejected = assert.rejects(stopped, /abort/i);
  setTimeout(() => owner.abort(), 10); await rejected; assert.equal(cancelled, 2);
}));

test('a forged brief cannot replace exact original evidence', async () => fixture(async (store, recall) => {
  const original = source(store, 'Only the desktop preference is established.');
  const result = await recall.prepare({ question: 'desktop preference', scope: {} }, signal());
  const passage = result.candidates[0]!.passages![0]!;
  assert.throws(() => store.recall.maintainBrief('forged', [ref(original)], [{ ...passage, text: 'The owner also authorized publishing.' }], []), /exact original/);
  const derived = store.knowledge.commit(batch([statement(original, 'An interpretation of the desktop preference.')]))[0]!;
  const inspected = store.knowledge.inspectPassage(derived.recordId, derived.revisionId, 0)!;
  assert.ok('passages' in inspected);
  assert.throws(() => store.recall.maintainBrief('derived', [ref(derived)], inspected.passages, []), /exact original/,
    'Exact derived text must not become original evidence in a topic brief.');
  assert.equal(store.recall.briefs('derived').length, 0);
}));

test('canonical hydration stops before oversized bodies and preserves required unread obligations', async () => fixture(async (store, recall) => {
  const huge = source(store, 'Rare hydration constraint. ' + 'Original private detail. '.repeat(2000));
  const interpretation = store.knowledge.commit(batch([statement(huge, 'Rare hydration constraint has an exception.')]))[0]!;
  const result = await recall.prepare({ question: 'rare hydration constraint', scope: {}, budget: { maximumHydratedBytes: 2000 } }, signal());
  assert.ok(result.recall!.spent.hydratedBytes <= 2000); assert.ok(!result.candidates.some(item => item.record.recordId === huge.recordId));
  assert.ok(!result.candidates.some(item => item.record.recordId === interpretation.recordId));
  assert.ok(result.recall!.gaps.some(gap => gap.kind === 'required-evidence' && gap.references?.some(item => item.recordId === huge.recordId)));
  assert.equal(result.recall!.stopReason, 'budget');
}));

test('model projection omissions cannot become used evidence until an exact passage was delivered', async () => fixture(async (store, recall) => {
  const original = source(store, 'The actual delivered fixture has a violet key.');
  const result = await recall.prepare({ question: 'delivered fixture violet', scope: {} }, signal());
  store.recall.delivered({}, [{ content: JSON.stringify({ knowledge: { recall: result.recall, candidates: [] } }) }]);
  assert.throws(() => store.recall.mark({}, { receiptId: result.recall!.id, used: [ref(original)] }), /omitted from the model request/);
  const callId = randomUUID();
  store.recall.delivered({}, [
    { content: null, tool_calls: [{ id: callId, function: { name: 'inspect_knowledge' } }] },
    { tool_call_id: callId, content: JSON.stringify(store.knowledge.inspectPassage(original.recordId, original.revisionId, 0, 20)) },
  ]);
  const receipt = store.recall.mark({}, { receiptId: result.recall!.id, used: [ref(original)] });
  assert.equal(receipt.evidence[0]!.state, 'used'); assert.equal(receipt.coverage.inspected, 1);
  assert.deepEqual(receipt.evidence[0]!.deliveredPassages, [{ start: 0, end: 20 }]);
}));

test('task completion marks declared recall use atomically and rejects changed evidence before delivery', async () => fixture(async (store, recall) => {
  const original = source(store, 'The completion fixture key is violet.');
  const interpretation = store.knowledge.commit(batch([statement(original, 'The completion fixture key is violet.')]))[0]!;
  const create = () => store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Read the completion fixture key.', model: 'fixture' })[0]!;
  const task = create(), claim = store.work.claim()!;
  const first = await recall.prepare({ question: task.goal, scope: { taskId: task.id } }, signal());
  store.work.advance(claim, 'completed', { result: { summary: 'Violet.', recall: { receiptId: first.recall!.id, used: [ref(original)] } } }, null);
  assert.equal(store.work.task(task.id)!.status, 'completed'); assert.equal(store.recall.inspect(first.recall!.id)!.coverage.used, 1);
  const next = create(), nextClaim = store.work.claim()!;
  const receipt = await recall.prepare({ question: next.goal, scope: { taskId: next.id } }, signal());
  const corrected = source(store, 'The completion fixture key is amber on the tablet only.');
  store.knowledge.commit(batch([statement(corrected, 'Completion key is amber on tablets only.', [{ role: 'qualifies', ...ref(interpretation) }])]));
  assert.throws(() => store.work.advance(nextClaim, 'completed', { result: { summary: 'Violet.', recall: { receiptId: receipt.recall!.id, used: [ref(original)] } } }, null), /changed/);
  assert.notEqual(store.work.task(next.id)!.status, 'completed'); assert.equal(store.recall.inspect(receipt.recall!.id)!.coverage.used, 0);
}));

test('a revised imported source keeps event, first capture and selected revision dates distinct', async () => fixture(async (store, recall, _adapter, path) => {
  const original = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Timestamp fixture old edition.', occurredAt: '2019-03-01T12:00:00Z', external: { namespace: 'recall-dates', id: 'edition' } } });
  const revised = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), baseRevisionId: original.revisionId, source: { kind: 'source', origin: 'import', text: 'Timestamp fixture revised edition.', occurredAt: '2019-03-01T12:00:00Z', external: { namespace: 'recall-dates', id: 'edition' } } });
  const observer = new Database(path);
  try {
    observer.prepare('UPDATE knowledge_revision SET recorded_at=? WHERE revision_id=?').run('2021-04-01T12:00:00Z', original.revisionId);
    observer.prepare('UPDATE knowledge_revision SET recorded_at=? WHERE revision_id=?').run('2026-10-01T12:00:00Z', revised.revisionId);
  } finally { observer.close(); }
  const result = await recall.prepare({ question: 'timestamp revised edition', scope: {} }, signal());
  const evidence = result.recall!.evidence.find(item => item.recordId === original.recordId)!;
  assert.equal(evidence.occurredAt, '2019-03-01T12:00:00Z'); assert.equal(evidence.capturedAt, '2021-04-01T12:00:00Z'); assert.equal(evidence.revisedAt, '2026-10-01T12:00:00Z');
}));

test('erasing a question removes its topic wording without promoting question provenance to answer evidence', async () => fixture(async (store, recall) => {
  const independent = source(store, 'The independent reader setting is serif and the sync setting is offline.');
  const commandId = randomUUID();
  store.accept({ version: 1, commandId, conversationId: 'main', content: 'Private-topic-cobalt. What were my reader and sync settings?' });
  const question = store.knowledge.input(commandId)!.source;
  const result = await recall.prepare({ question: 'reader sync settings', scope: { commandId }, useBriefs: true, topic: 'Private-topic-cobalt',
    facets: [{ id: 'reader', query: 'reader serif' }, { id: 'sync', query: 'sync offline' }] }, signal());
  const brief = store.recall.briefs('Private-topic-cobalt')[0]!;
  assert.ok(brief.dependencies.some(item => item.recordId === independent.recordId));
  assert.ok(!brief.dependencies.some(item => item.recordId === question.recordId)); assert.ok(brief.provenance!.some(item => item.recordId === question.recordId));
  assert.ok(!result.recall!.evidence.some(item => item.recordId === question.recordId));
  const plan = store.deletionPlan([question.recordId]); store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
  assert.equal(store.recall.briefs('Private-topic-cobalt').length, 0); assert.ok(store.knowledge.inspect(independent.recordId));
}));

test('application-scoped receipts ignore other application instructions during freshness checks', async () => fixture(async (store, recall) => {
  const owner = source(store, 'In the tablet application, use the light reader.');
  assert.equal(owner.content.kind, 'source');
  const text = owner.content.kind === 'source' ? owner.content.text : '';
  const instruction = store.knowledge.commit(batch([{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { kind: 'statement', mode: 'instruction', text: 'Use the light reader in the tablet application.', uncertainty: 'asserted',
      scope: { mode: 'contextual', basis: 'explicit', description: 'Tablet application only.', entities: [], targets: { applications: ['tablet'] } } },
    links: [{ role: 'derived_from', ...ref(owner), span: { start: 0, end: text.length, quote: text } }] }]))[0]!;
  source(store, 'The desktop reader has a serif preference.');
  const result = await recall.prepare({ question: 'desktop reader preference', scope: { application: 'desktop' } }, signal());
  assert.ok(!result.recall!.evidence.some(item => item.recordId === instruction.recordId));
  assert.equal(store.recall.inspect(result.recall!.id)!.freshness, 'current');
  assert.equal(store.recall.list({ application: 'tablet' }).items.length, 0); assert.equal(store.recall.list({ application: 'desktop' }).items.length, 1);
}));


for (const changed of [false, true]) test(`bounded task recall reaches review and retains exact unread obligations, changed=${changed}`, async () => fixture(async (store, recall) => {
  const instruction = withheldInstruction(store), taskId = randomUUID();
  store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Hello.', model: 'fixture' });
  const claim = store.work.claim()!;
  const prepared = await recall.prepare({ question: 'Hello.', scope: { taskId }, budget: { maximumInputTokens: 600, maximumQueries: 1, maximumRounds: 1 } }, signal());
  assert.equal(prepared.recall!.freshness, 'current');
  assert.ok(prepared.recall!.gaps.some(gap => gap.kind === 'required-evidence' && gap.references?.some(item => item.recordId === instruction.recordId)));
  assert.ok(!prepared.recall!.evidence.some(item => item.recordId === instruction.recordId));
  const offer = store.context.offer(taskId, claim.revision, undefined, prepared);
  const activation = store.context.accept(taskId, { offerId: offer.id, selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Independent retrieved evidence.' })), exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'irrelevant', reason: 'Unrelated fixture change.' })), gaps: ['The typography instruction and its qualification remain unread. This greeting does not rely on them.'] });
  assert.equal(activation.ready, true);
  assert.deepEqual(activation.recall?.unreadDependencies, prepared.recall!.unreadDependencies);
  assert.deepEqual(activation.recall?.gaps, prepared.recall!.gaps);
  store.context.assert(taskId, activation.id);
  if (changed) {
    reviseInstruction(store, instruction, 'instruction');
    assert.throws(() => store.context.assert(taskId, activation.id), /changed|review|accessible|current/);
    assert.throws(() => store.context.offer(taskId, claim.revision, undefined, prepared), /changed|current|guidance|recall/);
  } else {
    const admitted = store.work.admit(claim, { id: randomUUID(), adapter: 'finish_task', effectKey: 'finish', request: { summary: 'Hello.' }, resources: [], activationId: activation.id }, randomUUID());
    assert.equal(admitted.attempt.adapter, 'finish_task');
  }
}));
