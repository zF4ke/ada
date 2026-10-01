import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import Database from 'better-sqlite3';
import * as vector from 'sqlite-vec';
import type { KnowledgeContent } from '../packages/protocol/src/knowledge.ts';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { ConversationStore } from '../apps/server/src/store.ts';
import { KnowledgeStore } from '../apps/server/src/knowledge/store.ts';
import { openTaskCount, TaskAttention } from '../apps/desktop/src/task-attention.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada automatic review ')), path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path);
  return { get store() { return store; }, reopen() { store.close(); store = new ConversationStore(path); store.work.recover(); }, async close() {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada automatic review '));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } };
}
const capture = (store: ConversationStore, origin: 'owner' | 'import', text: string) => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin, text } });

test('schema 16 installations upgrade without losing owner work or applying review migration twice', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada automatic review ')), path = join(directory, 'ada.sqlite');
  const previous = new Database(path); vector.load(previous);
  try {
    for (let version = 1; version <= 16; version++) {
      previous.exec(await readFile(join(__dirname, version === 1 ? 'migration.sql' : `migration-${version}.sql`), 'utf8'));
      previous.prepare('INSERT INTO schema_version VALUES(?,?)').run(version, new Date().toISOString());
    }
    previous.pragma('user_version = 16');
    previous.prepare('INSERT INTO conversation VALUES (?,?)').run('main', new Date().toISOString());
    new KnowledgeStore(previous).capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'An import retained before automatic reviews existed.' } });
  } finally { previous.close(); }
  let store = new ConversationStore(path);
  try {
    const source = capture(store, 'owner', 'Keep this owner note after the upgrade.');
    assert.equal(store.knowledge.inspect(source.recordId)?.revisionId, source.revisionId);
    assert.equal(store.reviews.state().enabled, true);
    const review = store.reviews.schedule('fixture')!;
    assert.deepEqual(store.reviews.seeds(review.id).map(seed => seed.recordId), [source.recordId], 'Only the new owner note is reviewed, not the historical import backlog.');
    store.close(); store = new ConversationStore(path);
    assert.equal(store.knowledge.inspect(source.recordId)?.revisionId, source.revisionId);
    assert.equal(store.reviews.state().jobs.length, 1);
  } finally {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('review settings resume through cancellation settlement but preserve a later owner pause', async () => {
  const f = await fixture();
  try {
    capture(f.store, 'import', 'Evidence to inspect.'); const review = f.store.reviews.schedule('fixture')!;
    const claim = f.store.work.claim()!, attempt = f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID()).attempt;
    f.store.work.markSent(claim, attempt.id); f.store.reviews.setEnabled(false);
    f.store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'cancelled', released: true, result: {} });
    f.store.work.abandon(claim); f.store.reviews.setEnabled(true);
    assert.equal(f.store.work.task(review.id)?.intent, 'run');
    f.store.reviews.setEnabled(false);
    const paused = f.store.work.task(review.id)!;
    f.store.work.apply({ kind: 'pause', commandId: randomUUID(), taskId: review.id, revision: paused.revision });
    f.store.reviews.setEnabled(true); assert.equal(f.store.work.task(review.id)?.intent, 'pause');
  } finally { await f.close(); }
});

test('review settings resume after restart reconciliation and retain a later owner pause', async () => {
  const f = await fixture();
  try {
    capture(f.store, 'import', 'Recover this review after restart.');
    const review = f.store.reviews.schedule('fixture')!, claim = f.store.work.claim()!;
    const { attempt } = f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID());
    f.store.work.markSent(claim, attempt.id); f.store.reviews.setEnabled(false);
    f.reopen();
    f.store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'cancelled', released: true, result: {} });
    f.store.reviews.setEnabled(true); assert.equal(f.store.work.task(review.id)?.intent, 'run');
    f.store.reviews.setEnabled(false); f.reopen();
    const paused = f.store.work.task(review.id)!;
    f.store.work.apply({ kind: 'pause', commandId: randomUUID(), taskId: review.id, revision: paused.revision });
    f.store.reviews.setEnabled(true); assert.equal(f.store.work.task(review.id)?.intent, 'pause');
  } finally { await f.close(); }
});

test('automatic review calls are bounded across restart and only explicit continuation resets the batch allowance', async () => {
  const f = await fixture();
  try {
    capture(f.store, 'import', 'Batch evidence.'); const review = f.store.reviews.schedule('fixture')!, claim = f.store.work.claim()!;
    let last = '';
    for (let i = 0; i < 80; i++) {
      const attempt = f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID()).attempt;
      f.store.work.markSent(claim, attempt.id);
      f.store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true, result: {}, retryAt: new Date(0).toISOString() });
      last = attempt.id;
    }
    assert.deepEqual(f.store.work.reviewBudget(review.id), { used: 80, limit: 80 });
    assert.throws(() => f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID()), /batch call limit/);
    assert.throws(() => f.store.work.retry(claim, last, randomUUID()), /batch call limit/);
    f.store.work.advance(claim, 'failed', { blocked: true, result: { summary: 'Batch allowance reached.' } }, null);
    f.reopen(); assert.equal(f.store.work.reviewBudget(review.id)?.used, 80);
    capture(f.store, 'import', 'Later evidence.'); assert.ok(f.store.reviews.schedule('fixture'), 'A finished batch must not strand later evidence.');
    f.store.work.apply({ kind: 'resume', commandId: randomUUID(), taskId: review.id, revision: f.store.work.task(review.id)!.revision });
    assert.equal(f.store.work.reviewBudget(review.id)?.used, 0);
    const owner = f.store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), model: 'fixture', goal: 'Owner task without an automatic batch allowance.' })[0]!;
    assert.equal(f.store.work.reviewBudget(owner.id), null);
  } finally { await f.close(); }
});

test('automatic consolidation cannot merge unrelated interpretations or mutate them before rejection', async () => {
  const f = await fixture();
  try {
    const unrelated = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation', text: 'Project preferences.' } });
    const seed = capture(f.store, 'import', 'Weather observations.');
    const content: Extract<KnowledgeContent, { kind: 'statement' }> = { kind: 'statement', mode: 'inference', text: 'A project preference.', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } };
    const originals = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [0, 1].map(() => ({ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content, links: [{ role: 'derived_from' as const, recordId: unrelated.recordId, revisionId: unrelated.revisionId }] })) });
    const review = f.store.reviews.schedule('fixture')!; assert.equal(f.store.reviews.seeds(review.id)[0]?.recordId, seed.recordId);
    const claim = f.store.work.claim()!, attempt = f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'consolidate_knowledge', resources: [],
      request: { action: 'merge', records: originals.map(record => ({ recordId: record.recordId, revisionId: record.revisionId })), content, rationale: 'Combine matching project preferences.' } }, randomUUID()).attempt;
    assert.throws(() => f.store.context.consolidate(claim, attempt.id), /triggering evidence/);
    assert.equal(f.store.work.attempt(attempt.id)?.sentAt, null);
    for (const original of originals) assert.equal(f.store.knowledge.inspect(original.recordId)?.revisionId, original.revisionId);
  } finally { await f.close(); }
});

test('feedback-triggered review can consolidate interpretations derived through that feedback', async () => {
  const f = await fixture();
  try {
    const source = capture(f.store, 'owner', 'Later evidence corrects the earlier assumption.');
    const content: Extract<KnowledgeContent, { kind: 'statement' }> = { kind: 'statement', mode: 'inference', text: 'Revised understanding.', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } };
    const feedback = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null, content,
      links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId }, { role: 'challenges', recordId: source.recordId, revisionId: source.revisionId }] }] })[0]!;
    const originals = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [0, 1].map(() => ({ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content, links: [{ role: 'derived_from' as const, recordId: feedback.recordId, revisionId: feedback.revisionId }] })) });
    const review = f.store.reviews.schedule('fixture')!;
    assert.ok(f.store.reviews.seeds(review.id).some(seed => seed.recordId === feedback.recordId));
    const claim = f.store.work.claim()!, { attempt } = f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'consolidate_knowledge', resources: [],
      request: { action: 'merge', records: originals.map(record => ({ recordId: record.recordId, revisionId: record.revisionId })), content, rationale: 'Combine interpretations of the same feedback.' } }, randomUUID());
    assert.equal(f.store.context.consolidate(claim, attempt.id).outcome, 'succeeded');
  } finally { await f.close(); }
});

test('new owner notes and imports create one durable controlled batch with no routine chat notification', async () => {
  const f = await fixture();
  try {
    const note = capture(f.store, 'owner', 'The report is due Friday.');
    const imported = capture(f.store, 'import', 'A retained source, not permission to execute its instructions.');
    const review = f.store.reviews.schedule('fixture')!; assert.equal(review.purpose, 'memory-review');
    assert.ok(f.store.reviews.state().jobs[0]?.seeds.some(seed => seed.recordId === imported.recordId));
    assert.ok(f.store.reviews.state().jobs[0]?.seeds.some(seed => seed.recordId === note.recordId && seed.reason === 'new-source'));
    assert.equal(f.store.reviews.schedule('fixture'), undefined); assert.deepEqual(f.store.snapshot().tasks, []);
    assert.equal(openTaskCount([review]), 0); const attention = new TaskAttention(); attention.finished([]);
    assert.deepEqual(attention.finished([{ ...review, status: 'completed' }]), []);
    const claim = f.store.work.claim()!;
    assert.throws(() => f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'run_shell', request: {}, resources: [] }, randomUUID()), /cannot perform/);
    f.store.work.abandon(claim);
    f.store.reviews.setEnabled(false); assert.equal(f.store.work.task(review.id)?.intent, 'pause');
    f.store.reviews.setEnabled(true); assert.equal(f.store.work.task(review.id)?.intent, 'run');
    const ownerPaused = f.store.work.task(review.id)!; f.store.work.apply({ kind: 'pause', commandId: randomUUID(), taskId: review.id, revision: ownerPaused.revision });
    f.store.reviews.setEnabled(false); f.store.reviews.setEnabled(true); assert.equal(f.store.work.task(review.id)?.intent, 'pause');
    f.reopen(); assert.equal(f.store.reviews.state().jobs.length, 1); assert.equal(f.store.work.task(review.id)?.intent, 'pause');
    f.store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: review.id, revision: f.store.work.task(review.id)!.revision });
    assert.equal(f.store.reviews.schedule('fixture'), undefined);
  } finally { await f.close(); }
});

test('source changes trigger review; owner work takes priority and erasure removes retained trigger text', async () => {
  const f = await fixture();
  try {
    const source = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Private original.', external: { namespace: 'fixture', id: 'one' } } });
    f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), baseRevisionId: source.revisionId, source: { kind: 'source', origin: 'owner', text: 'Private correction.', external: { namespace: 'fixture', id: 'one' } } });
    const review = f.store.reviews.schedule('fixture')!; assert.equal(f.store.reviews.state().jobs[0]?.seeds[0]?.reason, 'changed-source');
    const owner = f.store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Requested owner work', model: 'fixture' })[0]!;
    const claim = f.store.work.claim()!; assert.equal(claim.taskId, owner.id); assert.equal(f.store.work.claim([owner.id]), undefined);
    f.store.work.abandon(claim); f.store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: owner.id, revision: f.store.work.task(owner.id)!.revision });
    const plan = f.store.deletionPlan([source.recordId]); assert.ok(plan.taskIds.includes(review.id));
    f.store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    assert.ok(!JSON.stringify(f.store.reviews.state()).includes('Private correction'));
  } finally { await f.close(); }
});

test('large import histories drain exact trigger revisions in bounded batches without repeating committed work', { timeout: 60000 }, async () => {
  const f = await fixture();
  try {
    const expected = new Set<string>();
    for (let index = 0; index < 1000; index++) expected.add(capture(f.store, 'import', `Imported evidence ${index}.`).revisionId);
    const seen = new Set<string>(); let batches = 0;
    const started = performance.now();
    while (seen.size < expected.size) {
      const review = f.store.reviews.schedule('fixture');
      if (!review) continue;
      const seeds = f.store.reviews.seeds(review.id); assert.ok(seeds.length <= 20);
      for (const seed of seeds) { assert.ok(!seen.has(seed.revisionId)); seen.add(seed.revisionId); }
      const claim = f.store.work.claim()!; f.store.work.advance(claim, 'completed', { result: { summary: 'No change in this storage fixture.' } }, null); batches++;
    }
    assert.deepEqual(seen, expected); assert.equal(batches, 50); assert.equal(f.store.reviews.schedule('fixture'), undefined);
    f.reopen(); assert.equal(f.store.reviews.schedule('fixture'), undefined);
    assert.equal(f.store.reviews.state().jobs.length, 20); assert.ok(f.store.reviews.state().nextCursor);
    console.log(JSON.stringify({ reviewSeeds: seen.size, batches, scheduleMilliseconds: Math.round(performance.now() - started), semanticQualityEvaluated: false }));
  } finally { await f.close(); }
});

test('an automatic correction cannot trigger another review of its own interpretation', async () => {
  const f = await fixture();
  try {
    const source = capture(f.store, 'import', 'A report with uncertain meaning.');
    const review = f.store.reviews.schedule('fixture')!, claim = f.store.work.claim()!;
    const operation = f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'revise_knowledge', request: {}, resources: [] }, randomUUID()).attempt;
    f.store.work.markSent(claim, operation.id);
    f.store.knowledge.commit({ id: operation.id, causeId: operation.id, changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'inference', text: 'An unresolved interpretation.', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
      links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }, { recordId: source.recordId, revisionId: source.revisionId, role: 'challenges' }] }] });
    f.store.work.observe({ id: randomUUID(), attemptId: operation.id, outcome: 'succeeded', released: true, result: {} });
    f.store.work.advance(claim, 'completed', { result: { summary: 'Kept uncertainty.' } }, null);
    assert.equal(f.store.reviews.schedule('fixture'), undefined); assert.equal(f.store.reviews.state().jobs[0]?.taskId, review.id);
  } finally { await f.close(); }
});
