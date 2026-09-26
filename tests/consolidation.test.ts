import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { ConversationStore } from '../apps/server/src/store.ts';
import { consolidateKnowledge } from '../apps/server/src/knowledge/consolidation.ts';
import type { KnowledgeChange, KnowledgeContent, KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada consolidation ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  const source = (text: string) => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } });
  const original = source('For library reports, use compact tables except in the accessibility appendix.'), exception = source('The accessibility appendix still needs wide spacing.');
  const content: Extract<KnowledgeContent, { kind: 'statement' }> = { kind: 'statement', text: 'Compact tables for library reports; wide appendix.', mode: 'preference', uncertainty: 'asserted',
    scope: { mode: 'contextual', basis: 'inferred', description: 'Library reports', entities: ['library'] } };
  const changes: KnowledgeChange[] = [0, 1].map(index => ({ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { ...content, text: index ? 'Library tables should be compact. Preserve wider appendix spacing.' : content.text },
    links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId }, { role: 'qualifies', recordId: exception.recordId, revisionId: exception.revisionId }] }));
  const records = store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes });
  const request = { action: 'merge', records: records.map(record => ({ recordId: record.recordId, revisionId: record.revisionId })), content, rationale: 'Duplicate interpretations of the same scoped preference.' };
  return { store, original, exception, records, request, close: async () => { store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada consolidation ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}
const undo = (record: KnowledgeRevision) => ({ action: 'undo', recordId: record.recordId, revisionId: record.revisionId, rationale: 'Keep separate interpretations after review.' });

test('consolidation retains original evidence and exceptions; undo restores validity without erasing later unrelated learning', async () => {
  const f = await fixture();
  try {
    const incoming = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { ...f.request.content, text: 'A separate qualification on the original interpretation.' }, links: [
        { role: 'derived_from', recordId: f.exception.recordId, revisionId: f.exception.revisionId },
        { role: 'qualifies', recordId: f.records[0]!.recordId, revisionId: f.records[0]!.revisionId },
      ] }] })[0]!;
    const merged = consolidateKnowledge(f.store.knowledge, randomUUID(), f.request).at(-1)!;
    assert.equal(merged.needsReview, false); assert.equal(merged.status, 'current');
    assert.equal(f.store.knowledge.lineage(merged.recordId).length, 1, 'Copied interpretations are one original observation');
    assert.ok(merged.links.some(link => link.role === 'qualifies' && link.recordId === f.exception.recordId));
    assert.deepEqual(f.store.knowledge.inspect(f.original.recordId), f.original);
    const active = f.store.search.query({ text: 'compact library' });
    assert.ok(active.candidates.some(item => item.record.recordId === incoming.recordId && item.requiredBy.includes(merged.recordId)), 'Incoming exceptions follow the merged interpretation');
    assert.ok(active.candidates.some(item => item.record.recordId === merged.recordId));
    for (const record of f.records) {
      const retired = f.store.knowledge.inspect(record.recordId)!;
      assert.equal(retired.status, 'superseded'); assert.ok(retired.validUntil);
      assert.ok(!active.candidates.some(item => item.record.recordId === record.recordId));
      assert.deepEqual(f.store.knowledge.inspect(record.recordId, record.revisionId)?.content, record.content);
    }
    const later = f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Unrelated later note.' } });
    consolidateKnowledge(f.store.knowledge, randomUUID(), undo(merged));
    for (const record of f.records) {
      const restored = f.store.knowledge.inspect(record.recordId)!;
      assert.equal(restored.status, 'current'); assert.equal(restored.validUntil, null); assert.deepEqual(restored.content, record.content);
    }
    assert.equal(f.store.knowledge.inspect(merged.recordId)?.status, 'superseded');
    assert.deepEqual(f.store.knowledge.inspect(later.recordId), later);
    const restored = f.store.search.query({ text: 'compact library' });
    assert.ok(f.records.every(record => restored.candidates.some(item => item.record.recordId === record.recordId)));
    assert.ok(!restored.candidates.some(item => item.record.recordId === merged.recordId));
  } finally { await f.close(); }
});

test('consolidation rejects widened scope and undo refuses to overwrite a later interpretation', async () => {
  const f = await fixture();
  try {
    assert.throws(() => consolidateKnowledge(f.store.knowledge, randomUUID(), { ...f.request, content: { ...f.request.content, scope: { ...f.request.content.scope, mode: 'global' } } }), /different scopes/);
    assert.ok(f.records.every(record => f.store.knowledge.inspect(record.recordId)?.revisionId === record.revisionId));
    const merged = consolidateKnowledge(f.store.knowledge, randomUUID(), f.request).at(-1)!;
    const original = f.store.knowledge.inspect(f.records[0]!.recordId)!;
    assert.ok(original.content.kind === 'statement');
    const changed = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: original.recordId, revisionId: randomUUID(), baseRevisionId: original.revisionId,
      content: { ...original.content, text: 'Keep this later reconsideration.' }, links: original.links }] })[0]!;
    assert.throws(() => consolidateKnowledge(f.store.knowledge, randomUUID(), undo(merged)), /evidence changed/);
    assert.deepEqual(f.store.knowledge.inspect(changed.recordId), changed);
    assert.equal(f.store.knowledge.inspect(f.records[1]!.recordId)?.status, 'superseded');
  } finally { await f.close(); }
});

test('consolidation uses task dispatch ownership, records one outcome, and rejects a stopped task', async () => {
  const f = await fixture();
  try {
    const start = () => {
      const taskId = randomUUID(); f.store.work.apply({ kind: 'start', commandId: randomUUID(), taskId, goal: 'Consolidate these interpretations.', model: 'fixture' });
      const claim = f.store.work.claim()!;
      const offer = f.store.context.offer(taskId, claim.revision, { text: 'compact library' });
      const activation = f.store.context.accept(taskId, { offerId: offer.id,
        selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Review evidence.' })),
        exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Consolidation inputs.' })), gaps: [] });
      const attemptId = randomUUID();
      f.store.work.admit(claim, { id: randomUUID(), effectKey: attemptId, adapter: 'consolidate_knowledge', request: f.request, resources: [], activationId: activation.id }, attemptId);
      return { claim, attemptId };
    };
    const stopped = start(); f.store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: stopped.claim.taskId, revision: stopped.claim.revision });
    assert.throws(() => f.store.context.consolidate(stopped.claim, stopped.attemptId));
    assert.ok(f.records.every(record => f.store.knowledge.inspect(record.recordId)?.revisionId === record.revisionId));
    f.store.work.recover();
    const running = start();
    const result = f.store.context.consolidate(running.claim, running.attemptId);
    assert.equal(result.outcome, 'succeeded');
    assert.deepEqual(f.store.context.consolidate(running.claim, running.attemptId), result);
  } finally { await f.close(); }
});
