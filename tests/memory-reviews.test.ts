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
import { ReviewPolicy } from '../apps/server/src/knowledge/review-policy.ts';
import { openTaskCount, TaskAttention } from '../apps/desktop/src/task-attention.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada automatic review ')), path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path);
  return { path, get store() { return store; }, reopen() { store.close(); store = new ConversationStore(path); store.work.recover(); }, async close() {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada automatic review '));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } };
}
const capture = (store: ConversationStore, origin: 'owner' | 'import', text: string) => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin, text } });

test('review lists omit retained model messages while keeping the outcome and canonical task intact', async () => {
  const f = await fixture();
  try {
    capture(f.store, 'owner', 'Remember the project preference.');
    const task = f.store.reviews.schedule('fixture')!;
    const continuation = { version: 1, messages: [{ role: 'tool', content: 'Large retained tool evidence'.repeat(1000) }], result: { summary: 'Reviewed the preference.', details: 'Retained outcome details' } };
    const db = new Database(f.path);
    try { db.prepare('UPDATE task SET continuation=? WHERE task_id=?').run(JSON.stringify(continuation), task.id); }
    finally { db.close(); }
    const presented = f.store.reviews.state().jobs[0]!.task!;
    assert.deepEqual(JSON.parse(JSON.stringify(presented.continuation)), { result: { summary: 'Reviewed the preference.' } });
    assert.equal(presented.id, task.id);
    assert.deepEqual(f.store.work.task(task.id)!.continuation, continuation);
    assert.ok(JSON.stringify(presented).length < JSON.stringify(f.store.work.task(task.id)).length / 10);
  } finally { await f.close(); }
});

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
    for (let i = 0; i < 16; i++) {
      const attempt = f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID()).attempt;
      f.store.work.markSent(claim, attempt.id);
      f.store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true, result: {}, retryAt: new Date(0).toISOString() });
      last = attempt.id;
    }
    assert.deepEqual(f.store.work.reviewBudget(review.id), { used: 16, limit: 16 });
    assert.throws(() => f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID()), /batch call limit/);
    assert.throws(() => f.store.work.retry(claim, last, randomUUID()), /batch call limit/);
    f.store.work.advance(claim, 'failed', { blocked: true, result: { summary: 'Batch allowance reached.' } }, null);
    f.reopen(); assert.equal(f.store.work.reviewBudget(review.id)?.used, 16);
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
    f.store.reviews.configure({ policy: { ...f.store.reviews.state().policy, maxTriggers: 20 } });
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


test('production polling retains pending evidence, waits for foreground input, and preserves cadence across restart', async () => {
  const f = await fixture();
  try {
    const now = Date.now();
    capture(f.store, 'owner', 'First evidence.');
    const first = f.store.reviews.poll('local/fixture', now)!;
    assert.equal(first.model, 'local/fixture');
    const claim = f.store.work.claim()!;
    f.store.work.advance(claim, 'completed', { result: { summary: 'Fixture review.' } }, null);
    capture(f.store, 'owner', 'Second evidence.');
    assert.equal(f.store.reviews.poll('local/fixture', now + 119000), undefined);
    assert.equal(f.store.reviews.state().cadence.pendingRecords, 1);
    f.reopen();
    const second = f.store.reviews.poll('local/fixture', now + 120000)!;
    assert.ok(second); assert.equal(f.store.reviews.seeds(second.id).length, 1);
    f.store.accept({ version: 1, commandId: randomUUID(), conversationId: 'main', content: 'Foreground message.' });
    assert.equal(f.store.work.claim(), undefined, 'A pending conversation must prevent background inference.');
    assert.equal(f.store.reviews.state().cadence.state, 'owner-active');
  } finally { await f.close(); }
});

test('periodic revisits rotate current retained evidence and never create empty inference batches', async () => {
  const f = await fixture();
  try {
    const now = Date.now();
    f.store.reviews.configure({ policy: { ...f.store.reviews.state().policy, maxTriggers: 1 } });
    assert.equal(f.store.reviews.poll('local/fixture', now + 86400001), undefined);
    assert.equal(f.store.reviews.state().jobs.length, 0);
    const next = Date.parse(f.store.reviews.state().cadence.nextRevisitAt);
    assert.ok(next > now + 86400001, 'An empty due check advances its durable deadline without a model call.');
    const sources = [capture(f.store, 'owner', 'Retained decision one.'), capture(f.store, 'owner', 'Retained decision two.')];
    for (let index = 0; index < 2; index++) {
      const job = f.store.reviews.schedule('local/fixture')!, claim = f.store.work.claim()!;
      f.store.work.advance(claim, 'completed', { result: { summary: 'No change.' } }, null);
      assert.ok(job);
    }
    f.reopen();
    const first = f.store.reviews.poll('local/fixture', next + 1)!, seed = f.store.reviews.seeds(first.id)[0]!;
    assert.equal(seed.reason, 'revisit'); assert.ok(sources.some(source => source.revisionId === seed.revisionId));
    f.store.work.advance(f.store.work.claim()!, 'completed', { result: { summary: 'Unchanged evidence remains unchanged.' } }, null);
    assert.equal(f.store.reviews.poll('local/fixture', next + 86400000), undefined);
    const second = f.store.reviews.poll('local/fixture', next + 86400002)!;
    assert.notEqual(f.store.reviews.seeds(second.id)[0]!.recordId, seed.recordId, 'The daily sample rotates rather than repeatedly reviewing the same first record.');
  } finally { await f.close(); }
});

test('blocked review exposes the queue and needs explicit continuation rather than automatic call storms', async () => {
  const f = await fixture();
  try {
    const now = Date.now(); capture(f.store, 'owner', 'Evidence.');
    const review = f.store.reviews.poll('local/fixture', now)!, claim = f.store.work.claim()!;
    f.store.work.advance(claim, 'waiting', { blocked: true, stage: 'model' }, 'Provider interrupted the response.');
    capture(f.store, 'owner', 'Later evidence.');
    for (let index = 1; index <= 20; index++) assert.equal(f.store.reviews.poll('local/fixture', now + index * 86400000), undefined);
    assert.equal(f.store.reviews.state().jobs.length, 1);
    assert.equal(f.store.reviews.state().cadence.state, 'blocked');
    assert.equal(f.store.reviews.state().cadence.pendingRecords, 1);
    f.reopen(); const task = f.store.work.task(review.id)!;
    f.store.work.apply({ kind: 'resume', commandId: randomUUID(), taskId: task.id, revision: task.revision });
    assert.equal(f.store.work.task(task.id)!.status, 'ready');
    assert.throws(() => f.store.reviews.configure({ policy: { ...f.store.reviews.state().policy, maxModelCalls: 0 } }), /supported range/);
    assert.equal(f.store.reviews.state().policy.maxModelCalls, 16);
  } finally { await f.close(); }
});


test('quiet review polling uses indexed pending-input checks and the latest accepted row on a large input archive', async () => {
  const f = await fixture();
  let db: Database.Database | undefined;
  try {
    const source = capture(f.store, 'owner', 'Structural archive fixture.');
    db = new Database(f.path); const connection = db;
    const insert = db.prepare('INSERT INTO input_command(command_id,conversation_id,source_revision_id,fingerprint,received_at,handling,interpretation_revision_id) VALUES(?,?,?,?,?,?,NULL)');
    db.transaction(() => {
      for (let index = 0; index < 10000; index++) insert.run(randomUUID(), 'main', source.revisionId, 'fixture', '2020-01-01T00:00:00.000Z', 'handled');
    })();
    const plan = db.prepare("EXPLAIN QUERY PLAN SELECT 1 FROM input_command WHERE handling IN ('pending','interpreting') LIMIT 1").all() as { detail: string }[];
    assert.ok(plan.some(row => row.detail.includes('input_command_pending')), 'Quiet polling must use the small partial index, not scan retained conversation.');
    const policy = new ReviewPolicy(db), started = performance.now();
    for (let index = 0; index < 1000; index++) { assert.equal(policy.ownerActive(), false); policy.deadline(); }
    console.log(JSON.stringify({ archivedInputs: 10000, quietChecks: 1000, quietMilliseconds: Math.round(performance.now() - started) }));
    const commandId = randomUUID(); insert.run(commandId, 'main', source.revisionId, 'fixture', '2019-01-01T00:00:00.000Z', 'pending');
    assert.equal(policy.ownerActive(), true);
    connection.prepare("UPDATE input_command SET handling='handled' WHERE command_id=?").run(commandId);
    assert.equal(policy.deadline(), Date.parse('2019-01-01T00:00:00.000Z') + 30000, 'Inactivity follows the latest accepted row even after a clock correction.');
  } finally { db?.close(); await f.close(); }
});
