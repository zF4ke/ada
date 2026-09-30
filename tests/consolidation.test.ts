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

test('new exact relationships reuse an existing interpretation while different direction and scope remain distinct', async () => {
  const f = await fixture();
  try {
    const change: KnowledgeChange = { recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'relationship', relation: 'Helps', description: 'Compact tables help reading in library reports.', state: 'proposed', scope: f.request.content.scope },
      links: [{ role: 'derived_from', recordId: f.original.recordId, revisionId: f.original.revisionId },
        ...f.records.map(record => ({ role: 'participant' as const, recordId: record.recordId, revisionId: record.revisionId }))] };
    const first = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [change] })[0]!;
    const duplicate = { ...change, recordId: randomUUID(), revisionId: randomUUID(), links: [...change.links].reverse() };
    assert.throws(() => f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [duplicate] }), new RegExp(first.recordId));
    assert.equal(f.store.knowledge.inspect(duplicate.recordId), undefined);
    if (change.content.kind !== 'relationship') throw new Error('Fixture shape changed.');
    const direction = { ...duplicate, content: { ...change.content, description: 'Reading helps compact tables.' } };
    assert.equal(f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [direction] }).length, 1);
    const scoped = { ...duplicate, recordId: randomUUID(), revisionId: randomUUID(), content: { ...change.content, scope: { ...change.content.scope, description: 'Audit reports' } } };
    assert.equal(f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [scoped] }).length, 1);
  } finally { await f.close(); }
});

test('duplicate relationships within one batch roll back every new record', async () => {
  const f = await fixture();
  try {
    const changes: KnowledgeChange[] = [0, 1].map(() => ({ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'relationship', relation: 'Helps', description: 'A scoped candidate connection.', state: 'proposed', scope: f.request.content.scope },
      links: [{ role: 'derived_from', recordId: f.original.recordId, revisionId: f.original.revisionId },
        ...f.records.map(record => ({ role: 'participant' as const, recordId: record.recordId, revisionId: record.revisionId }))] }));
    assert.throws(() => f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes }), /batch repeats/);
    for (const change of changes) assert.equal(f.store.knowledge.inspect(change.recordId), undefined);
  } finally { await f.close(); }
});

test('relationship consolidation preserves participants, independent evidence and incoming exceptions through undo', async () => {
  const f = await fixture();
  try {
    const content: Extract<KnowledgeContent, { kind: 'relationship' }> = { kind: 'relationship', relation: 'Useful together',
      description: 'Compact tables and careful reading help library reports, with the appendix exception retained.', state: 'proposed', scope: f.request.content.scope };
    const relations = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [0, 1].map(index => ({
      recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null, content: { ...content, relation: index ? '  useful   together  ' : content.relation,
        description: index ? 'Careful reading works with compact library tables; the accessibility appendix stays wide.' : content.description },
      links: [{ role: 'derived_from' as const, recordId: f.original.recordId, revisionId: f.original.revisionId },
        { role: 'qualifies' as const, recordId: f.exception.recordId, revisionId: f.exception.revisionId },
        ...(index ? [...f.records].reverse() : f.records).map(record => ({ role: 'participant' as const, recordId: record.recordId, revisionId: record.revisionId }))],
    })) });
    const incoming = f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { ...f.request.content, text: 'This relationship does not apply to the accessibility appendix.' }, links: [
        { role: 'derived_from', recordId: f.exception.recordId, revisionId: f.exception.revisionId }, { role: 'qualifies', recordId: relations[0]!.recordId, revisionId: relations[0]!.revisionId },
      ] }] })[0]!;
    const merged = consolidateKnowledge(f.store.knowledge, randomUUID(), { action: 'merge', records: relations.map(record => ({ recordId: record.recordId, revisionId: record.revisionId })), content,
      rationale: 'Both descriptions express the same contextual combination, direction and appendix exception.' }).at(-1)!;
    assert.equal(merged.content.kind, 'relationship');
    assert.equal(merged.links.filter(link => link.role === 'participant').length, 2);
    assert.equal(f.store.knowledge.lineage(merged.recordId).length, 1, 'Two interpretations did not manufacture independent evidence.');
    assert.ok(merged.links.some(link => link.role === 'qualifies' && link.recordId === f.exception.recordId));
    const result = f.store.search.query({ text: 'careful reading compact library' });
    assert.ok(result.candidates.some(candidate => candidate.record.recordId === incoming.recordId && candidate.requiredBy.includes(merged.recordId)));
    for (const relation of relations) {
      assert.equal(f.store.knowledge.inspect(relation.recordId)?.status, 'superseded');
      assert.deepEqual(f.store.knowledge.inspect(relation.recordId, relation.revisionId)?.content, relation.content);
    }
    consolidateKnowledge(f.store.knowledge, randomUUID(), undo(merged));
    for (const relation of relations) assert.deepEqual(f.store.knowledge.inspect(relation.recordId)?.content, relation.content);
    assert.equal(f.store.knowledge.inspect(merged.recordId)?.status, 'superseded');
    assert.deepEqual(f.store.knowledge.inspect(f.original.recordId), f.original);
  } finally { await f.close(); }
});

test('relationship consolidation refuses different participants, evidence states and scope without retiring originals', async () => {
  const f = await fixture();
  try {
    const content: Extract<KnowledgeContent, { kind: 'relationship' }> = { kind: 'relationship', relation: 'Useful together', description: 'Library report combination.', state: 'proposed', scope: f.request.content.scope };
    const create = (other: typeof content, participant: KnowledgeRevision) => f.store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{
      recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null, content: other, links: [
        { role: 'derived_from', recordId: f.original.recordId, revisionId: f.original.revisionId },
        { role: 'participant', recordId: f.records[0]!.recordId, revisionId: f.records[0]!.revisionId },
        { role: 'participant', recordId: participant.recordId, revisionId: participant.revisionId },
      ],
    }] })[0]!;
    const first = create(content, f.records[1]!);
    for (const second of [create(content, f.exception), create({ ...content, state: 'supported' }, f.records[1]!),
      create({ ...content, scope: { ...content.scope, description: 'Observatory reports' } }, f.records[1]!)]) {
      assert.throws(() => consolidateKnowledge(f.store.knowledge, randomUUID(), { action: 'merge', records: [first, second].map(record => ({ recordId: record.recordId, revisionId: record.revisionId })),
        content, rationale: 'These must remain separate.' }), /different participants|different scopes/);
      assert.equal(f.store.knowledge.inspect(first.recordId)?.revisionId, first.revisionId);
      assert.equal(f.store.knowledge.inspect(second.recordId)?.revisionId, second.revisionId);
    }
  } finally { await f.close(); }
});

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
