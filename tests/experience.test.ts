import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { KnowledgeChange, KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada experience ')), path = join(directory, 'ada.sqlite'), store = new ConversationStore(path);
  const capture = (text: string) => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } });
  const spacing = capture('Try wider spacing in the report.'), typeface = capture('Try the serif typeface in the report.');
  const taskId = randomUUID(); store.work.apply({ commandId: randomUUID(), kind: 'start', taskId, goal: 'Make a report with wider spacing and a serif typeface.', model: 'fixture' });
  const claim = store.work.claim([])!, offer = store.context.offer(taskId, claim.revision);
  const activation = store.context.accept(taskId, { offerId: offer.id, selections: [spacing, typeface].map(item => ({ recordId: item.recordId, revisionId: item.revisionId, purpose: 'A design option for this report.' })), exclusions: [], reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'applicable', reason: 'Report options.' })), gaps: [] });
  const attemptId = randomUUID(); store.work.admit(claim, { id: randomUUID(), effectKey: 'fixture-render', adapter: 'fixture-render', request: {}, resources: [], activationId: activation.id }, attemptId);
  store.work.markSent(claim, attemptId); store.work.observe({ id: randomUUID(), attemptId, outcome: 'succeeded', released: true, result: { fixture: true } });
  return { store, path, taskId, claim, spacing, typeface, attemptId, capture,
    finish() { return store.work.advance(claim, 'completed', null, null); },
    async close() { store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada experience ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); },
  };
}
const change = (content: KnowledgeChange['content'], links: KnowledgeChange['links']): KnowledgeChange => ({ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null, content, links });
const commit = (store: ConversationStore, changes: KnowledgeChange[]) => store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes });

test('completion and its experience commit atomically, exposing context without automatic credit', async () => {
  const f = await fixture(), db = new Database(f.path);
  try {
    db.exec("CREATE TRIGGER reject_experience BEFORE INSERT ON task_experience BEGIN SELECT RAISE(ABORT,'fixture journal failure'); END");
    assert.throws(() => f.finish(), /fixture journal failure/);
    assert.equal(f.store.work.task(f.taskId)?.status, 'running');
    assert.equal(f.store.knowledge.browse().records.length, 2);
    db.exec('DROP TRIGGER reject_experience');
    const finished = f.finish(), inspected = f.store.experience.inspect(f.taskId);
    assert.ok('experience' in inspected && inspected.experience?.content.kind === 'experience');
    assert.equal(inspected.experience.content.attribution, 'unassessed');
    assert.ok(inspected.exposure); assert.ok(inspected.observations);
    assert.equal(inspected.exposure.length, 2);
    assert.equal(inspected.observations[0]?.attemptId, f.attemptId);
    assert.equal(inspected.experience.links.filter(link => link.role === 'choice').length, 0);
    assert.equal(f.store.experience.capture(finished)?.recordId, inspected.experience.recordId);
    assert.equal(f.store.knowledge.browse().records.length, 4);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  } finally { db.close(); await f.close(); }
});

test('delayed partial feedback revises only the addressed choice and keeps the original outcome', async () => {
  const f = await fixture();
  try {
    f.finish(); const original = f.store.experience.inspect(f.taskId);
    assert.ok('experience' in original && original.experience?.content.kind === 'experience');
    const experience = original.experience;
    const content = 'The wider spacing helped. I have not decided about the typeface.';
    const commandId = randomUUID(); f.store.accept({ version: 1, commandId, conversationId: 'main', content });
    const feedback = f.store.knowledge.input(commandId)!.source;
    const request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content }], tools: interpretationTools });
    f.store.interpretation.prepare(commandId, request);
    const span = { start: 0, end: content.length, quote: content };
    f.store.interpretation.commit(commandId, request.id, [{ kind: 'note', meaning: content, span }], [{
      recordId: experience.recordId, baseRevisionId: experience.revisionId,
      content: { ...experience.content, summary: 'The owner found the wider spacing useful in this report; typeface remains unassessed.', attribution: 'supported' },
      links: [...experience.links, { role: 'derived_from', recordId: feedback.recordId, revisionId: feedback.revisionId, span },
        { role: 'feedback', recordId: feedback.recordId, revisionId: feedback.revisionId, span },
        { role: 'choice', recordId: f.spacing.recordId, revisionId: f.spacing.revisionId }],
    }]);
    const history = f.store.knowledge.history(experience.recordId); assert.equal(history.length, 2);
    assert.equal(history[0]!.content.kind === 'experience' && history[0]!.content.attribution, 'unassessed');
    assert.deepEqual(history[1]!.links.filter(link => link.role === 'choice').map(link => link.recordId), [f.spacing.recordId]);
    assert.equal(f.store.knowledge.history(f.typeface.recordId).length, 1);
    assert.deepEqual(f.store.knowledge.inspect(experience.links[0]!.recordId)?.revisionId, experience.links[0]!.revisionId);
    assert.equal(f.store.work.snapshot().tasks.length, 1, 'Quiet feedback did not create unrelated work.');
  } finally { await f.close(); }
});

test('attribution cannot be promoted using only exposure and copied support retains shared provenance', async () => {
  const f = await fixture();
  try {
    f.finish(); const inspected = f.store.experience.inspect(f.taskId);
    assert.ok('experience' in inspected && inspected.experience?.content.kind === 'experience');
    const experience = inspected.experience;
    assert.throws(() => commit(f.store, [{ recordId: experience.recordId, revisionId: randomUUID(), baseRevisionId: experience.revisionId,
      content: { kind: 'experience', taskId: f.taskId, summary: 'Unsupported attribution.', attempts: [f.attemptId], attribution: 'supported' }, links: experience.links }]), /Attribution must name/);
    const feedback = f.capture('The spacing helped in this report.');
    const summaries: KnowledgeRevision[] = [];
    for (let i = 0; i < 3; i++) summaries.push(commit(f.store, [change({ kind: 'statement', mode: 'inference', text: `Summary ${i} of the same feedback.`, uncertainty: 'unknown',
      scope: { mode: 'contextual', basis: 'inferred', description: 'This report.', entities: [] } }, [{ role: 'derived_from', recordId: feedback.recordId, revisionId: feedback.revisionId }])])[0]!);
    const relation = commit(f.store, [change({ kind: 'relationship', relation: 'spacing and report readability', description: 'A proposed relation for this report.', state: 'proposed',
      scope: { mode: 'contextual', basis: 'inferred', description: 'This report.', entities: [] } }, [
        { role: 'derived_from', recordId: feedback.recordId, revisionId: feedback.revisionId },
        ...[f.spacing, f.typeface].map(item => ({ role: 'participant' as const, recordId: item.recordId })),
        ...summaries.map(item => ({ role: 'supports' as const, recordId: item.recordId, revisionId: item.revisionId })),
      ])])[0]!;
    const evidence = f.store.experience.evidence(relation.recordId);
    assert.ok(evidence.supporting); assert.equal(evidence.supporting.claims.length, 3);
    assert.deepEqual(evidence.supporting.distinctSourceIds, [feedback.recordId]);
    assert.equal(f.store.knowledge.inspect(relation.recordId)?.revisionId, relation.revisionId, 'Inspection did not reinforce or rewrite the relation.');
  } finally { await f.close(); }
});

test('deleted evidence is not reconstructed through the experience inspector', async () => {
  const f = await fixture(), db = new Database(f.path);
  try {
    f.finish(); const inspected = f.store.experience.inspect(f.taskId);
    assert.ok('experience' in inspected && inspected.experience);
    db.prepare('UPDATE knowledge_record SET deleted_at=? WHERE record_id=?').run(new Date().toISOString(), inspected.experience.links[0]!.recordId);
    assert.deepEqual(f.store.experience.inspect(f.taskId), { unavailable: true });
  } finally { db.close(); await f.close(); }
});
