import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import type { KnowledgeOffer, KnowledgeDecision } from '../packages/protocol/src/activation.ts';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'Ada activation ')), path = join(dir, 'ada.sqlite'), store = new ConversationStore(path), observer = new Database(path);
  return { store, observer, close: async () => { observer.close(); store.close(); assert.equal(dirname(resolve(dir)), resolve(tmpdir())); assert.ok(basename(dir).startsWith('Ada activation ')); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}
function source(store: ConversationStore, text: string) { return store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } }); }
function start(store: ConversationStore) {
  const taskId = randomUUID(); store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Write the report.', model: 'fixture' }); return store.work.claim()!;
}
function select(offer: KnowledgeOffer): KnowledgeDecision {
  return { offerId: offer.id, selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Fixture source evidence.' })),
    exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'irrelevant', reason: 'The fixture establishes that this change is unrelated.' })), gaps: [] };
}

test('raw web response assets remain passive while corrections and interpretations require review', async () => {
  const f = await fixture();
  try {
    const claim = start(f.store), activation = f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision)));
    const observed = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation', text: 'Official source response.', external: { namespace: 'ada/web/fixture', id: randomUUID() } } });
    const content = { kind: 'asset' as const, name: 'Original web response', mediaType: 'text/html', hash: 'a'.repeat(64), bytes: 100, purpose: 'Original bytes.' };
    f.store.knowledge.registerAsset({ hash: content.hash, bytes: content.bytes, path: 'fixture/source.html' });
    const links = [{ role: 'derived_from' as const, recordId: observed.recordId, revisionId: observed.revisionId }];
    const asset = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null, content, links }] })[0]!;
    assert.doesNotThrow(() => f.store.context.assert(claim.taskId, activation.id));
    assert.equal(f.store.context.offer(claim.taskId, claim.revision).changes.length, 0);
    assert.ok(f.store.knowledge.inspect(asset.recordId), 'Original bytes remain retained and discoverable.');
    f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: asset.recordId, revisionId: randomUUID(), baseRevisionId: asset.revisionId, content: { ...content, purpose: 'Corrected provenance.' }, links }] });
    assert.throws(() => f.store.context.assert(claim.taskId, activation.id), /relevance review|changed/);
  } finally { await f.close(); }
});

test('fresh screenshot provenance and its derived asset do not interrupt unrelated concurrent tasks', async t => {
  for (const origin of ['observation', 'import'] as const) await t.test(origin, async () => {
    const f = await fixture();
    try {
      const first = start(f.store), second = start(f.store);
      const activations = [first, second].map(claim => f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision))));
      const producer = randomUUID(), path = 'candidate/chat.png', hash = 'a'.repeat(64);
      f.store.knowledge.registerAsset({ hash, bytes: 42, path: 'fixture/chat.png' });
      const original = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin,
        text: origin === 'import' ? JSON.stringify({ taskId: producer, path, hash, bytes: 42, mediaType: 'image/png' }) : 'Foreground-window capture metadata.',
        external: { namespace: origin === 'import' ? `ada/image-import/${producer}` : `ada/screen/${producer}`, id: origin === 'import' ? `${path}/${hash}` : randomUUID() } } });
      const image = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
        content: { kind: 'asset', name: path, mediaType: 'image/png', hash, bytes: 42, purpose: 'Inspect another task candidate.' },
        links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId }] }] })[0]!;
      for (const [index, claim] of [first, second].entries()) {
        assert.doesNotThrow(() => f.store.context.assert(claim.taskId, activations[index]!.id), 'Passive screenshot source and asset cannot force unrelated relevance review.');
        assert.equal(f.store.context.offer(claim.taskId, claim.revision).changes.length, 0);
      }
      assert.equal(f.store.knowledge.inspect(image.recordId)?.revisionId, image.revisionId, 'Passive evidence remains retained.');
    } finally { await f.close(); }
  });
});

test('passive image correction and ordinary source imports still require task review', async () => {
  const f = await fixture();
  try {
    const original = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation', text: 'Capture provenance.' } });
    const hash = 'b'.repeat(64); f.store.knowledge.registerAsset({ hash, bytes: 42, path: 'fixture/capture.png' });
    const content = { kind: 'asset' as const, name: 'capture.png', mediaType: 'image/png', hash, bytes: 42, purpose: 'Original capture.' };
    const links = [{ role: 'derived_from' as const, recordId: original.recordId, revisionId: original.revisionId }];
    const image = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null, content, links }] })[0]!;
    const claim = start(f.store);
    const activation = f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision, { text: 'capture', directIds: [image.recordId] })));
    f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: image.recordId, revisionId: randomUUID(), baseRevisionId: image.revisionId,
      content: { ...content, purpose: 'Corrected capture attribution.' }, links }] });
    assert.throws(() => f.store.context.assert(claim.taskId, activation.id), /relevance review|changed/);
    const reviewed = f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision)));
    f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'The report now uses corrected totals.' } });
    assert.throws(() => f.store.context.assert(claim.taskId, reviewed.id), /relevance review/);
  } finally { await f.close(); }
});

test('new raw observations remain retrievable without interrupting other task dispatch', async () => {
  const f = await fixture();
  try {
    const owner = source(f.store, 'Write the report using the existing totals.');
    const claim = start(f.store);
    const activation = f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision, { directIds: [owner.recordId], text: 'report' })));
    const observed = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: {
      kind: 'source', origin: 'observation', text: 'An independent Markdown documentation page.', external: { namespace: `ada/browser/${randomUUID()}`, id: randomUUID() } } });
    assert.doesNotThrow(() => f.store.context.assert(claim.taskId, activation.id), 'A newly observed page cannot invalidate another task\'s authority.');
    assert.equal(f.store.knowledge.inspect(observed.recordId)?.revisionId, observed.revisionId);
    assert.ok(f.store.search.query({ text: 'Markdown', directIds: [observed.recordId] }).guidance.some(item => item.record.recordId === observed.recordId));
    const id = randomUUID();
    f.store.work.admit(claim, { id: randomUUID(), adapter: 'fixture', effectKey: 'write', request: {}, resources: [], activationId: activation.id }, id);
    f.store.work.markSent(claim, id);
    source(f.store, 'Change the report before the next write.');
    assert.throws(() => f.store.context.assert(claim.taskId, activation.id), /relevance review/);
  } finally { await f.close(); }
});

test('dispatch freshness checks use references rather than rehydrating memory bodies and reranking retrieval', async () => {
  const f = await fixture();
  try {
    const owner = source(f.store, 'Use the original totals for this report.');
    const claim = start(f.store);
    const activation = f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision, { directIds: [owner.recordId], text: 'report' })));
    const inspect = f.store.knowledge.inspect, query = f.store.search.query;
    f.store.knowledge.inspect = () => { throw new Error('Dispatch rehydrated an entire memory body.'); };
    f.store.search.query = () => { throw new Error('Dispatch reranked memory retrieval.'); };
    try { assert.doesNotThrow(() => f.store.context.assert(claim.taskId, activation.id)); }
    finally { f.store.knowledge.inspect = inspect; f.store.search.query = query; }
  } finally { await f.close(); }
});

test('revisions of selected observations still require review before dispatch', async () => {
  const f = await fixture();
  try {
    const request = { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source' as const, origin: 'observation' as const,
      text: 'Observed report totals are quarterly.', external: { namespace: 'fixture-observation', id: randomUUID() } } };
    const original = f.store.knowledge.capture(request), claim = start(f.store);
    const activation = f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision, { directIds: [original.recordId], text: 'report' })));
    f.store.knowledge.capture({ ...request, id: randomUUID(), baseRevisionId: original.revisionId, source: { ...request.source, text: 'Observed report totals changed to annual.' } });
    assert.throws(() => f.store.context.assert(claim.taskId, activation.id), /relevance review|changed/);
  } finally { await f.close(); }
});

test('activation selection preserves original evidence, deduplicates its receipt and checks task ownership', async () => {
  const f = await fixture();
  try {
    const original = source(f.store, 'Keep uncertainty visible in the report.');
    const claim = start(f.store), offer = f.store.context.offer(claim.taskId, claim.revision, { text: 'report', directIds: [original.recordId] });
    assert.throws(() => f.store.context.accept(claim.taskId, { ...select(offer), selections: [] }), /omitted/);
    const decision = select(offer), activation = f.store.context.accept(claim.taskId, decision);
    assert.equal(activation.records[0]?.revisionId, original.revisionId); assert.equal(activation.evidence[0]?.revisionId, original.revisionId);
    assert.deepEqual(f.store.context.accept(claim.taskId, decision), activation);
    assert.throws(() => f.store.context.accept(randomUUID(), decision), /another task/);
    assert.throws(() => f.store.context.accept(claim.taskId, { ...decision, gaps: ['Changed receipt.'] }), /another decision/);
    f.store.context.assert(claim.taskId, activation.id);
  } finally { await f.close(); }
});

test('inspection receipts retain exact recursive identities without selecting them or interpreting prose', async () => {
  const f = await fixture();
  try {
    const original = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Private unrelated datum.' } });
    const untouched = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'An independent datum.' } });
    const priorId = randomUUID(); f.store.work.apply({ kind: 'start', taskId: priorId, commandId: randomUUID(), goal: 'Record a prior outcome.', model: 'fixture' });
    const priorClaim = f.store.work.claim()!; f.store.work.advance(priorClaim, 'completed', {}, null);
    const claim = start(f.store), offer = f.store.context.offer(claim.taskId, claim.revision);
    const observed = { records: [{ recordId: original.recordId, revisionId: original.revisionId }], nested: { task: { id: priorId } },
      prose: `Mention ${untouched.recordId}`, serializedProse: JSON.stringify({ recordId: untouched.recordId, revisionId: untouched.revisionId }) };
    f.store.context.expose(claim, observed); f.store.context.expose(claim, observed);
    const receipt = JSON.parse((f.observer.prepare('SELECT value FROM knowledge_offer WHERE offer_id=?').get(offer.id) as { value: string }).value).inspectionExposure;
    assert.deepEqual(receipt, { records: [{ recordId: original.recordId, revisionId: original.revisionId }], taskIds: [priorId] });
    assert.ok(!('inspectionExposure' in f.store.context.offered(offer.id)));
    const activation = f.store.context.accept(claim.taskId, select(offer));
    assert.ok(!activation.records.some(record => record.recordId === original.recordId));
    f.store.context.offer(claim.taskId, claim.revision);
    assert.ok(f.store.deletionPlan([original.recordId]).taskIds.includes(claim.taskId));
    assert.ok(!f.store.deletionPlan([untouched.recordId]).taskIds.includes(claim.taskId));
    f.store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: claim.taskId, revision: claim.revision });
    assert.throws(() => f.store.context.expose(claim, observed), /Task intent changed/);
  } finally { await f.close(); }
});

test('unprocessed imports remain usable as sources while stale interpretations still block dispatch', async () => {
  const f = await fixture();
  try {
    const request = { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source' as const, origin: 'import' as const,
      text: 'The report uses quarterly totals.', external: { namespace: 'report-fixture', id: 'notes' } } };
    const original = f.store.knowledge.capture(request), claim = start(f.store);
    assert.equal(original.needsReview, false);
    assert.ok(f.store.knowledge.processing().length, 'Digestion remains pending.');
    const activated = f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision, { text: 'report', directIds: [original.recordId] })));
    f.store.context.assert(claim.taskId, activated.id);
    assert.equal(activated.records[0]?.origin, 'import');
    const derived = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'inference', text: 'Report totals are quarterly.', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
      links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId }] }] })[0]!;
    f.store.knowledge.capture({ ...request, id: randomUUID(), baseRevisionId: original.revisionId, source: { ...request.source, text: 'The report now uses annual totals.' } });
    const changed = f.store.context.offer(claim.taskId, claim.revision, { text: 'report', directIds: [derived.recordId] });
    assert.throws(() => f.store.context.accept(claim.taskId, select(changed)), /needs processing review/);
    const inspected = f.store.knowledge.inspect(derived.recordId)!;
    assert.equal(inspected.needsReview, true);
    assert.equal(f.store.knowledge.inspect(derived.recordId)?.needsReview, true, 'Task relevance review cannot certify a stale interpretation.');
  } finally { await f.close(); }
});

test('a change between operation admission and dispatch prevents its first effect', async () => {
  const f = await fixture();
  try {
    const claim = start(f.store), offer = f.store.context.offer(claim.taskId, claim.revision), activation = f.store.context.accept(claim.taskId, select(offer));
    const attemptId = randomUUID();
    f.store.work.admit(claim, { id: randomUUID(), adapter: 'fixture', effectKey: 'write', request: {}, resources: [], activationId: activation.id }, attemptId);
    source(f.store, 'Change the report before writing it.');
    assert.throws(() => f.store.work.markSent(claim, attemptId), /relevance review/);
    assert.equal(f.store.work.attempt(attemptId)?.sentAt, null);
    const next = f.store.context.offer(claim.taskId, claim.revision);
    assert.equal(next.changes.length, 1);
    assert.throws(() => f.store.context.accept(claim.taskId, { ...select(next), reviews: [] }), /every offered change/);
  } finally { await f.close(); }
});

test('uncertain change review survives later offers and unrelated intake retains selected evidence', async () => {
  const f = await fixture();
  try {
    const original = source(f.store, 'Report guidance.'), claim = start(f.store);
    const initial = f.store.context.offer(claim.taskId, claim.revision, { text: 'report', directIds: [original.recordId] });
    f.store.context.accept(claim.taskId, select(initial));
    source(f.store, 'An ambiguous change.');
    const next = f.store.context.offer(claim.taskId, claim.revision), uncertain = select(next);
    uncertain.reviews = uncertain.reviews.map(review => ({ ...review, disposition: 'uncertain', reason: 'Which report does this concern?' }));
    const held = f.store.context.accept(claim.taskId, uncertain);
    assert.equal(held.ready, true, 'Ambiguous relevance must not suspend explicitly authorized work');
    f.store.context.assert(claim.taskId, held.id);
    assert.equal(held.decision.reviews[0]?.disposition, 'uncertain');
    source(f.store, 'The other report.');
    const clarified = f.store.context.offer(claim.taskId, claim.revision);
    assert.equal(clarified.changes.length, 2, 'An old unresolved review cannot vanish behind a newer watermark');
    const resolved = f.store.context.accept(claim.taskId, select(clarified));
    assert.ok(resolved.records.some(record => record.revisionId === original.revisionId));
    f.store.context.assert(claim.taskId, resolved.id);
  } finally { await f.close(); }
});

test('activation writes roll back with delivery review and newer owner intent rejects selection', async () => {
  const f = await fixture();
  try {
    const claim = start(f.store); source(f.store, 'New report evidence.');
    const offer = f.store.context.offer(claim.taskId, claim.revision);
    f.observer.exec("CREATE TRIGGER reject_review BEFORE UPDATE ON knowledge_delivery BEGIN SELECT RAISE(ABORT,'fixture review failure'); END");
    assert.throws(() => f.store.context.accept(claim.taskId, select(offer)), /review failure/);
    assert.equal(f.store.context.current(claim.taskId), undefined);
    assert.equal((f.observer.prepare('SELECT count(*) AS n FROM knowledge_activation').get() as { n: number }).n, 0);
    f.observer.exec('DROP TRIGGER reject_review');
    f.store.work.apply({ kind: 'pause', taskId: claim.taskId, revision: claim.revision, commandId: randomUUID() });
    assert.throws(() => f.store.context.accept(claim.taskId, select(offer)), /intent changed/);
  } finally { await f.close(); }
});

test('activation inspection and cached offers withhold deleted supporting quotations', async () => {
  const f = await fixture();
  try {
    const original = source(f.store, 'Private report.'), claim = start(f.store), offer = f.store.context.offer(claim.taskId, claim.revision);
    const activation = f.store.context.accept(claim.taskId, select(offer));
    f.observer.prepare('UPDATE knowledge_record SET deleted_at=? WHERE record_id=?').run(new Date().toISOString(), original.recordId);
    assert.equal(f.store.context.inspect(activation.id)?.ready, false);
    assert.throws(() => f.store.context.offered(offer.id), /accessible/);
    assert.throws(() => f.store.context.assert(claim.taskId, activation.id));
  } finally { await f.close(); }
});

test('bounded change reviews catch up without discarding unchanged selected evidence', async () => {
  const f = await fixture();
  try {
    const original = source(f.store, 'Report requirement.'), claim = start(f.store);
    const initial = f.store.context.offer(claim.taskId, claim.revision); f.store.context.accept(claim.taskId, select(initial));
    for (let i = 0; i < 130; i++) source(f.store, `Unrelated fixture note ${i}.`);
    let batches = 0;
    for (;;) {
      const offer = f.store.context.offer(claim.taskId, claim.revision);
      assert.ok(offer.changes.length <= 64);
      const activated = f.store.context.accept(claim.taskId, select(offer));
      assert.ok(activated.records.some(record => record.revisionId === original.revisionId));
      batches++;
      if (!offer.moreChanges) { f.store.context.assert(claim.taskId, activated.id); break; }
      assert.throws(() => f.store.context.assert(claim.taskId, activated.id), /relevance review/);
    }
    assert.equal(batches, 3);
  } finally { await f.close(); }
});

test('guidance becoming applicable with time invalidates an otherwise unchanged activation', async t => {
  const f = await fixture();
  try {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') });
    const original = source(f.store, 'Use green tomorrow.'), recordId = randomUUID();
    f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId, revisionId: randomUUID(), baseRevisionId: null,
      validFrom: '2026-01-02T00:00:00Z', content: { kind: 'statement', mode: 'instruction', text: 'Use green.', uncertainty: 'asserted',
        scope: { mode: 'global', basis: 'explicit', description: '', entities: [] } },
      links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId, span: { start: 0, end: 19, quote: 'Use green tomorrow.' } }] }] });
    const claim = start(f.store), offer = f.store.context.offer(claim.taskId, claim.revision);
    const activation = f.store.context.accept(claim.taskId, select(offer));
    f.store.context.assert(claim.taskId, activation.id);
    t.mock.timers.setTime(Date.parse('2026-01-02T00:00:01Z'));
    assert.throws(() => f.store.context.assert(claim.taskId, activation.id), /Newly applicable/);
    const fresh = f.store.context.offer(claim.taskId, claim.revision);
    assert.ok(fresh.candidates.guidance.some(item => item.record.recordId === recordId));
    f.store.context.assert(claim.taskId, f.store.context.accept(claim.taskId, select(fresh)).id);
  } finally { t.mock.timers.reset(); await f.close(); }
});

test('a qualification becoming applicable with time requires review outside the direct guidance pool', async t => {
  const f = await fixture();
  try {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-01-01T00:00:00Z') });
    const original = source(f.store, 'Report guidance.'), instructionId = randomUUID(), revisionId = randomUUID(), qualifierId = randomUUID();
    const evidence = { role: 'derived_from' as const, recordId: original.recordId, revisionId: original.revisionId, span: { start: 0, end: 16, quote: 'Report guidance.' } };
    f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [
      { recordId: instructionId, revisionId, baseRevisionId: null, content: { kind: 'statement', mode: 'instruction', text: 'Write reports.', uncertainty: 'asserted', scope: { mode: 'global', basis: 'explicit', description: '', entities: [] } }, links: [evidence] },
      { recordId: qualifierId, revisionId: randomUUID(), baseRevisionId: null, validFrom: '2026-01-02T00:00:00Z', content: { kind: 'statement', mode: 'inference', text: 'An exception.', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } }, links: [evidence, { role: 'qualifies', recordId: instructionId, revisionId }] },
    ] });
    const claim = start(f.store), offer = f.store.context.offer(claim.taskId, claim.revision);
    const activation = f.store.context.accept(claim.taskId, select(offer));
    f.store.context.assert(claim.taskId, activation.id);
    t.mock.timers.setTime(Date.parse('2026-01-02T00:00:01Z'));
    assert.throws(() => f.store.context.assert(claim.taskId, activation.id), /Newly applicable/);
  } finally { t.mock.timers.reset(); await f.close(); }
});

test('task knowledge revisions commit with their operation outcome and cannot run after Stop', async () => {
  const f = await fixture();
  try {
    const original = source(f.store, 'Prefer compact report tables.'), claim = start(f.store);
    const activation = f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision)));
    const request = { changes: [{ content: { kind: 'statement', mode: 'preference', text: 'Compact report tables.', uncertainty: 'asserted',
      scope: { mode: 'contextual', basis: 'explicit', description: 'Reports.', entities: ['report'] } },
      links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId, span: { start: 0, end: 29, quote: 'Prefer compact report tables.' } }] }] };
    const attempt = f.store.work.admit(claim, { id: randomUUID(), effectKey: 'knowledge', adapter: 'revise_knowledge', request, resources: [], activationId: activation.id }, randomUUID()).attempt;
    f.observer.exec("CREATE TRIGGER reject_observation BEFORE INSERT ON operation_observation BEGIN SELECT RAISE(ABORT,'fixture outcome failure'); END");
    assert.throws(() => f.store.context.revise(claim, attempt.id), /outcome failure/);
    assert.equal(f.store.work.attempt(attempt.id)?.sentAt, null);
    assert.equal(f.store.knowledge.browse().records.length, 1, 'Knowledge rolls back with a missing operation observation');
    f.observer.exec('DROP TRIGGER reject_observation');
    const result = f.store.context.revise(claim, attempt.id);
    assert.equal(result.outcome, 'succeeded'); assert.equal(result.released, true);
    assert.deepEqual(f.store.context.revise(claim, attempt.id), result);
    assert.equal(f.store.knowledge.browse().records.length, 2);
    assert.throws(() => f.store.context.assert(claim.taskId, activation.id), /relevance review/);
    const next = f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision)));
    const stopped = f.store.work.admit(claim, { id: randomUUID(), effectKey: 'after-stop', adapter: 'revise_knowledge', request, resources: [], activationId: next.id }, randomUUID()).attempt;
    f.store.work.apply({ kind: 'stop', taskId: claim.taskId, revision: claim.revision, commandId: randomUUID() });
    assert.throws(() => f.store.context.revise(claim, stopped.id));
    assert.equal(f.store.knowledge.browse().records.length, 2);
  } finally { await f.close(); }
});


test('a full page of retained uncertainty cannot starve newer task controls', async () => {
  const f = await fixture();
  try {
    const claim = start(f.store);
    f.store.context.accept(claim.taskId, select(f.store.context.offer(claim.taskId, claim.revision)));
    for (let index = 0; index < 64; index++) source(f.store, `Unresolved unrelated observation ${index}.`);
    const first = f.store.context.offer(claim.taskId, claim.revision), decision = select(first);
    decision.reviews = decision.reviews.map(review => ({ ...review, disposition: 'uncertain', reason: 'Relevance is not yet established.' }));
    f.store.context.accept(claim.taskId, decision);
    const latest = source(f.store, 'Use the revised report destination.');
    const next = f.store.context.offer(claim.taskId, claim.revision);
    assert.ok(next.changes.some(change => change.records.some(ref => ref.recordId === latest.recordId)));
    assert.equal(next.moreChanges, false); assert.ok(next.through > first.through);
    const reviewed = select(next); reviewed.reviews = reviewed.reviews.map(review => ({ ...review, disposition: next.changes.find(change => change.sequence === review.sequence)!.records.some(ref => ref.recordId === latest.recordId) ? 'applicable' : 'uncertain' }));
    const current = f.store.context.accept(claim.taskId, reviewed); f.store.context.assert(claim.taskId, current.id);
    const later = f.store.context.offer(claim.taskId, claim.revision);
    assert.equal(later.changes.length, 64, 'The uncertainty omitted to make room remains retrievable.');
  } finally { await f.close(); }
});
