import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import type { TaskClaim } from '../packages/protocol/src/work.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada insights ')), path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path);
  const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'The audit layout requires explicit approval. Routine drafts may use automatic styling.' } });
  const task = store.reviews.schedule('fixture')!, claim = store.work.claim()!;
  function select() {
    const offer = store.context.offer(task.id, store.work.task(task.id)!.revision, { text: 'audit approval', directIds: [source.recordId] });
    return store.context.accept(task.id, { offerId: offer.id,
      selections: [...offer.candidates.guidance, ...offer.candidates.candidates].filter(item => !item.record.needsReview).map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Exact fixture evidence.' })),
      exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Fixture triggering evidence.' })), gaps: [] });
  }
  select();
  const report = { kind: 'question' as const, text: 'Does explicit approval still apply to audit layouts? Routine drafts have a different rule.',
    evidence: [{ recordId: source.recordId, revisionId: source.revisionId }], triggerRecordIds: [source.recordId] };
  function admit(request: typeof report = report, active: TaskClaim = claim) {
    return store.work.admit(active, { id: randomUUID(), effectKey: randomUUID(), adapter: 'report_memory_insight', request, resources: [], activationId: store.context.current(task.id)!.id }, randomUUID()).attempt;
  }
  return { get store() { return store; }, path, source, task, claim, report, select, admit,
    reopen() { store.close(); store = new ConversationStore(path); },
    async close() { store.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } };
}

test('material review insights deduplicate atomically and retain independent per-client delivery receipts after restart', async () => {
  const f = await fixture();
  try {
    const first = f.admit(), result = f.store.insights.report(f.claim, first.id);
    assert.equal(result.outcome, 'succeeded');
    assert.deepEqual(f.store.insights.report(f.claim, first.id), result, 'Operation replay does not create another insight.');
    const duplicate = f.admit({ ...f.report, text: `  ${f.report.text.toUpperCase()}  ` });
    assert.equal((f.store.insights.report(f.claim, duplicate.id).result as { created: boolean }).created, false);
    const client = randomUUID(), other = randomUUID(), page = f.store.insights.page(client);
    assert.equal(page.items.length, 1); assert.equal(f.store.snapshot().messages.length, 0, 'Reporting never fabricates owner input.');
    assert.equal(f.store.work.snapshot(false).tasks.length, 0, 'Routine review remains outside owner tasks.');
    f.store.insights.acknowledge(client, page.items[0]!.id, 'notified');
    f.reopen();
    assert.equal(f.store.insights.page(client, 'notified').items.length, 0);
    assert.equal(f.store.insights.page(client).items.length, 1, 'Windows notification does not dismiss chat.');
    assert.equal(f.store.insights.page(other, 'notified').items.length, 1);
    f.store.insights.acknowledge(client, page.items[0]!.id, 'dismissed');
    assert.equal(f.store.insights.page(client).items.length, 0);
    assert.equal(f.store.insights.page(other).items.length, 1, 'Client dismissal does not hide another client finding.');
    f.store.insights.acknowledge(other, page.items[0]!.id, 'dismissed');
    assert.equal(f.store.insights.page(other, 'notified').items.length, 0, 'Dismissal before notification suppresses a later Windows notice.');
  } finally { await f.close(); }
});

test('unrelated triggers, stale evidence and stale task authority cannot publish an insight', async () => {
  const f = await fixture();
  try {
    const unrelated = f.admit({ ...f.report, triggerRecordIds: [randomUUID()] });
    assert.throws(() => f.store.insights.report(f.claim, unrelated.id), /actual triggering/);
    assert.equal(f.store.work.attempt(unrelated.id)?.sentAt, null);
    f.store.work.observe({ id: randomUUID(), attemptId: unrelated.id, outcome: 'failed', released: true, result: {} });
    const pending = f.admit();
    f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'inference', text: 'New audit qualification.', uncertainty: 'tentative',
        scope: { mode: 'contextual', basis: 'inferred', description: 'Audit reports', entities: ['audit'] } },
      links: [{ role: 'derived_from', recordId: f.source.recordId, revisionId: f.source.revisionId }, { role: 'qualifies', recordId: f.source.recordId, revisionId: f.source.revisionId }] }] });
    assert.throws(() => f.store.insights.report(f.claim, pending.id), /review|changed|stale/i);
    assert.equal(f.store.insights.page(randomUUID()).items.length, 0);
  } finally { await f.close(); }
});

test('changed evidence withdraws the visible finding and linked deletion removes its text and receipts', async () => {
  const f = await fixture();
  try {
    const attempt = f.admit(); f.store.insights.report(f.claim, attempt.id);
    const client = randomUUID(), insight = f.store.insights.page(client).items[0]!;
    f.store.insights.acknowledge(client, insight.id, 'notified');
    f.store.work.abandon(f.claim);
    const db = new Database(f.path);
    try {
      db.prepare("UPDATE knowledge_revision SET status='superseded' WHERE revision_id=?").run(f.source.revisionId);
      assert.equal(f.store.insights.page(client).items.length, 0);
      db.prepare("UPDATE knowledge_revision SET status='current' WHERE revision_id=?").run(f.source.revisionId);
    } finally { db.close(); }
    const plan = f.store.deletionPlan([f.source.recordId]);
    f.store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    const observer = new Database(f.path);
    try {
      assert.equal((observer.prepare('SELECT count(*) AS n FROM memory_insight').get() as { n: number }).n, 0);
      assert.equal((observer.prepare('SELECT count(*) AS n FROM memory_insight_receipt').get() as { n: number }).n, 0);
    } finally { observer.close(); }
    f.reopen(); assert.equal(f.store.insights.page(client).items.length, 0);
  } finally { await f.close(); }
});

test('Stop invalidates an admitted report before either insight or dispatch receipt commits', async () => {
  const f = await fixture();
  try {
    const attempt = f.admit();
    f.store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: f.task.id, revision: f.store.work.task(f.task.id)!.revision });
    assert.throws(() => f.store.insights.report(f.claim, attempt.id), /changed|ownership|claim|intent|stale|worker/i);
    assert.equal(f.store.insights.page(randomUUID()).items.length, 0);
    assert.equal(f.store.work.attempt(attempt.id)?.sentAt, null);
  } finally { await f.close(); }
});
