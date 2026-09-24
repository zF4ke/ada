import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { retrievalPolicy } from '../apps/server/src/knowledge/search.ts';
import type { KnowledgeChange, KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'Ada retrieval ')), path = join(dir, 'ada.sqlite'), store = new ConversationStore(path), observer = new Database(path);
  return { store, observer, close: async () => { observer.close(); store.close(); assert.equal(dirname(resolve(dir)), resolve(tmpdir())); assert.ok(basename(dir).startsWith('Ada retrieval ')); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}
function source(store: ConversationStore, text: string) {
  return store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } });
}
function statement(original: KnowledgeRevision, text: string, instruction = false): KnowledgeChange {
  if (original.content.kind !== 'source') throw new Error('Expected source');
  return { recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { kind: 'statement', text, mode: instruction ? 'instruction' : 'inference', uncertainty: instruction ? 'asserted' : 'tentative', scope: { mode: instruction ? 'global' : 'unknown', basis: instruction ? 'explicit' : 'inferred', description: '', entities: [] } },
    links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId, span: { start: 0, end: original.content.text.length, quote: original.content.text } }] };
}
const batch = (changes: KnowledgeChange[]) => ({ id: randomUUID(), causeId: randomUUID(), changes });
const all = (result: ReturnType<ConversationStore['search']['query']>) => [...result.guidance, ...result.candidates];

test('rare instructions and their contrary evidence bypass ordinary candidate limits', async () => {
  const f = await fixture();
  try {
    const original = source(f.store, 'Always retain uncertainty. Except where I provide explicit evidence.');
    const instruction = statement(original, 'Retain uncertainty.', true), exception = statement(original, 'Explicit evidence can resolve uncertainty.');
    exception.links.push({ role: 'qualifies', recordId: instruction.recordId, revisionId: instruction.revisionId });
    const challenge = statement(original, 'A separate qualification must also remain visible.');
    challenge.links.push({ role: 'challenges', recordId: instruction.recordId, revisionId: instruction.revisionId });
    f.store.knowledge.commit(batch([instruction, exception, challenge]));
    for (let i = 0; i < 8; i++) source(f.store, `Popular report report report ${i}.`);
    const result = f.store.search.query({ text: 'report', policy: { ...retrievalPolicy, lexical: 1, related: 1 } });
    assert.ok(result.guidance.some(item => item.record.recordId === instruction.recordId));
    assert.ok(result.candidates.some(item => item.record.recordId === exception.recordId));
    assert.ok(result.candidates.some(item => item.record.recordId === challenge.recordId));
    assert.equal(result.coverage.limited, true);
    const interpretations = all(result).filter(item => [instruction.recordId, exception.recordId, challenge.recordId].includes(item.record.recordId));
    assert.ok(interpretations.every(item => item.lineage.length === 1 && item.lineage[0]!.recordId === original.recordId));
    assert.equal(interpretations.length, 3, 'Shared lineage does not discard distinct contrary interpretations');
  } finally { await f.close(); }
});

test('search checks current revisions, time and deleted evidence even when old index rows remain', async () => {
  const f = await fixture();
  try {
    const original = source(f.store, 'Alpha café report'), initial = statement(original, 'Alpha interpretation');
    f.store.knowledge.commit(batch([initial]));
    assert.ok(all(f.store.search.query({ text: 'café OR " *' })).some(item => item.record.recordId === original.recordId));
    f.store.knowledge.commit(batch([{ ...initial, revisionId: randomUUID(), baseRevisionId: initial.revisionId,
      content: { ...initial.content, text: 'Beta interpretation' } as KnowledgeChange['content'], validFrom: '2026-01-01T00:00:00Z', validUntil: '2027-01-01T00:00:00Z' }]));
    assert.ok(!all(f.store.search.query({ text: 'Beta', at: '2025-01-01T00:00:00Z' })).some(item => item.record.recordId === initial.recordId));
    assert.ok(all(f.store.search.query({ text: 'Beta', at: '2026-06-01T00:00:00Z' })).some(item => item.record.recordId === initial.recordId));
    f.observer.prepare('INSERT INTO knowledge_fts(record_id,revision_id,body) VALUES(?,?,?)').run(initial.recordId, initial.revisionId, 'ObsoleteOnly');
    assert.equal(all(f.store.search.query({ text: 'ObsoleteOnly' })).length, 0);
    f.observer.prepare('UPDATE knowledge_record SET deleted_at=? WHERE record_id=?').run(new Date().toISOString(), original.recordId);
    const unavailable = f.store.search.query({ text: 'Beta', at: '2026-06-01T00:00:00Z', directIds: [initial.recordId] });
    assert.equal(all(unavailable).length, 0); assert.deepEqual(unavailable.coverage.missingDirectIds, [initial.recordId]);
  } finally { await f.close(); }
});

test('exact semantic search uses one generation, current input hashes and finite nonzero vectors', async () => {
  const f = await fixture();
  try {
    f.observer.prepare('INSERT INTO embedding_generation VALUES(?,?,?)').run('fixture-a', 'fixture-model', 2);
    f.observer.prepare('INSERT INTO embedding_generation VALUES(?,?,?)').run('fixture-b', 'fixture-model', 3);
    const a = source(f.store, 'First topic'), b = source(f.store, 'Second topic');
    const inputs = f.store.search.embeddingInputs('fixture-a');
    const first = inputs.find(item => item.recordId === a.recordId)!;
    assert.throws(() => f.store.search.storeVectors('fixture-a', [{ ...first, vector: [0, 0] }]), /cosine/);
    assert.throws(() => f.store.search.storeVectors('fixture-a', [{ ...first, vector: [1, Infinity] }]), /generation/);
    assert.throws(() => f.store.search.storeVectors('fixture-b', [{ ...first, vector: [1, 0] }]), /generation/);
    f.store.search.storeVectors('fixture-a', inputs.map(item => ({ ...item, vector: item.recordId === a.recordId ? [1, 0] : [0, 1] })));
    const result = f.store.search.query({ text: '', embedding: { generation: 'fixture-a', vector: [0.1, 1] } });
    assert.equal(result.candidates[0]?.record.recordId, b.recordId);
    assert.equal(result.coverage.embedded, 2); assert.equal(result.coverage.limited, false);
    assert.equal(f.store.search.embeddingInputs('fixture-a').length, 0);
    assert.equal(f.store.search.embeddingInputs('fixture-b').length, 2);
    assert.throws(() => f.store.search.storeVectors('fixture-a', [{ ...first, vector: [0, 1] }]), /different result/);
    f.observer.prepare('UPDATE knowledge_record SET deleted_at=? WHERE record_id=?').run(new Date().toISOString(), a.recordId);
    assert.throws(() => f.store.search.storeVectors('fixture-a', [{ ...first, vector: [1, 0] }]), /no longer current/);
    assert.equal(f.store.search.query({ text: '', embedding: { generation: 'fixture-a', vector: [1, 0] } }).coverage.embedded, 1);
  } finally { await f.close(); }
});

test('explicit task and application exclusions apply before ranking while inferred scope remains discoverable', async () => {
  const f = await fixture();
  try {
    const taskId = randomUUID(), otherTask = randomUUID(), original = source(f.store, 'Use annotations only for the reader task.');
    const scoped = statement(original, 'Use annotations.', true), inferred = statement(original, 'Annotations may transfer to another task.');
    if (scoped.content.kind !== 'statement' || inferred.content.kind !== 'statement') throw new Error('Expected statements');
    scoped.content.scope = { mode: 'contextual', basis: 'explicit', description: 'The reader task.', entities: [], targets: { taskIds: [taskId], applications: ['reader'] } };
    inferred.content.scope = { mode: 'contextual', basis: 'inferred', description: 'Possibly the reader.', entities: [], targets: { taskIds: [taskId] } };
    f.store.knowledge.commit(batch([scoped, inferred]));
    const matched = f.store.search.query({ text: 'annotations', taskId, application: 'reader' });
    assert.ok(matched.guidance.some(item => item.record.recordId === scoped.recordId));
    const excluded = f.store.search.query({ text: 'annotations', taskId: otherTask, application: 'reader' });
    assert.ok(!all(excluded).some(item => item.record.recordId === scoped.recordId));
    assert.ok(all(excluded).some(item => item.record.recordId === inferred.recordId));
    assert.ok(!all(f.store.search.query({ text: 'annotations', taskId, application: 'editor' })).some(item => item.record.recordId === scoped.recordId));
    assert.ok(f.store.search.query({ text: '' }).guidance.some(item => item.record.recordId === scoped.recordId), 'Missing query context does not become a known exclusion');
  } finally { await f.close(); }
});
