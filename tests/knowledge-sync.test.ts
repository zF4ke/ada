import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import type { KnowledgeRevision, KnowledgeChange } from '../packages/protocol/src/knowledge.ts';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'Ada sync '));
  const a = new ConversationStore(join(root, 'a.sqlite')), b = new ConversationStore(join(root, 'b.sqlite'));
  function exchange(from: ConversationStore, to: ConversationStore) {
    const path = join(root, `${randomUUID()}.sqlite`); from.transfer.writeSnapshot(path);
    const plan = to.transfer.inspectSnapshot(path);
    for (const id of plan.localErasureRoots) { const deletion = to.deletionPlan([id]); to.eraseKnowledge(randomUUID(), [id], deletion.fingerprint); }
    return to.transfer.mergeSnapshot(path, join(root, 'assets'));
  }
  return { root, a, b, exchange, async close() { a.close(); b.close(); assert.equal(dirname(resolve(root)), resolve(tmpdir())); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } };
}
function capture(store: ConversationStore, text: string) { return store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } }); }
function statement(source: KnowledgeRevision, text: string): KnowledgeChange {
  return { recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { kind: 'statement', mode: 'inference', text, uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
    links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] };
}
const commit = (store: ConversationStore, change: KnowledgeChange) => store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [change] })[0]!;

function revisionChain(store: ConversationStore, path: string, count: number, cycle = false) {
  const source = capture(store, 'Deep retained source history.');
  store.transfer.writeSnapshot(path);
  const snapshot = new Database(path);
  try {
    const seed = JSON.parse((snapshot.prepare('SELECT value FROM revisions WHERE id=?').get(source.revisionId) as { value: string }).value);
    const ids = Array.from({ length: count }, () => randomUUID());
    snapshot.transaction(() => {
      snapshot.prepare('DELETE FROM revisions').run();
      const insert = snapshot.prepare('INSERT INTO revisions VALUES(?,?)');
      // Portable snapshots need not retain the sender's physical insertion order.
      for (let index = count - 1; index >= 0; index--) insert.run(ids[index], JSON.stringify({ ...seed,
        revisionId: ids[index], baseRevisionId: index ? ids[index - 1] : cycle ? ids.at(-1) : null }));
      snapshot.prepare('UPDATE records SET value=? WHERE id=?').run(JSON.stringify({ recordId: source.recordId,
        kind: 'source', heads: [ids.at(-1)], withdrawn: false }), source.recordId);
    })();
  } finally { snapshot.close(); }
}

test('deep newest-first snapshot history is independent of the JavaScript call stack', async () => {
  const f = await fixture();
  try {
    const path = join(f.root, 'deep.sqlite');
    revisionChain(f.a, path, 12000);
    assert.deepEqual(f.b.transfer.inspectSnapshot(path), { erased: [], localErasureRoots: [], assets: [] });
    assert.equal(f.b.transfer.summary().records, 0, 'Inspection must not publish remote knowledge.');
  } finally { await f.close(); }
});

test('iterative snapshot inspection still rejects ancestry cycles', async () => {
  const f = await fixture();
  try {
    const path = join(f.root, 'cycle.sqlite');
    revisionChain(f.a, path, 64, true);
    assert.throws(() => f.b.transfer.inspectSnapshot(path), /revision history contains a cycle/);
    assert.equal(f.b.transfer.summary().records, 0);
  } finally { await f.close(); }
});

test('external source erasure covers independently imported copies and their derivatives', async () => {
  const f = await fixture();
  try {
    const imported = (store: ConversationStore) => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Private imported document.', external: { namespace: 'fixture/docs', id: 'same-document' } } });
    const a = imported(f.a), b = imported(f.b), derived = commit(f.b, statement(b, 'A private interpretation.'));
    assert.notEqual(a.recordId, b.recordId);
    const stale = join(f.root, 'stale.sqlite'); f.b.transfer.writeSnapshot(stale);
    const deletion = f.a.deletionPlan([a.recordId]); f.a.eraseKnowledge(randomUUID(), [a.recordId], deletion.fingerprint);
    f.exchange(f.a, f.b);
    assert.equal(f.b.knowledge.inspect(b.recordId), undefined);
    assert.equal(f.b.knowledge.inspect(derived.recordId), undefined);
    f.exchange(f.b, f.a);
    assert.equal(f.a.knowledge.inspect(b.recordId), undefined);
    assert.equal(f.a.transfer.mergeSnapshot(stale, join(f.root, 'assets')).added, 0);
    assert.equal(f.b.transfer.mergeSnapshot(stale, join(f.root, 'assets')).added, 0);
    assert.throws(() => imported(f.a), /deleted/); assert.throws(() => imported(f.b), /deleted/);
    assert.equal(f.a.transfer.summary().records, 0); assert.equal(f.b.transfer.summary().records, 0);
  } finally { await f.close(); }
});

test('resuming a failed task cannot alter an already recorded experience or block later sync', async () => {
  const f = await fixture();
  try {
    const taskId = randomUUID(); f.a.work.apply({ commandId: randomUUID(), taskId, kind: 'start', model: 'fixture', goal: 'Try a task that can resume.' });
    const claim = f.a.work.claim([])!; f.a.work.advance(claim, 'failed', null, 'A recoverable failure.');
    const experience = f.a.experience.capture(f.a.work.task(taskId)!)!;
    assert.equal(experience.content.kind, 'experience');
    const context = f.a.knowledge.experienceContext(experience.revisionId, experience.content as Extract<KnowledgeRevision['content'], { kind: 'experience' }>);
    f.exchange(f.a, f.b);
    const failed = f.a.work.task(taskId)!;
    f.a.work.apply({ commandId: randomUUID(), kind: 'resume', taskId, revision: failed.revision });
    assert.equal(f.a.work.task(taskId)?.status, 'ready');
    f.exchange(f.a, f.b); f.exchange(f.b, f.a);
    assert.deepEqual(f.a.knowledge.experienceContext(experience.revisionId, experience.content as Extract<KnowledgeRevision['content'], { kind: 'experience' }>), context);
    assert.equal(f.b.knowledge.inspect(experience.recordId)?.revisionId, experience.revisionId);
    const next = capture(f.a, 'Knowledge saved after resuming.');
    f.exchange(f.a, f.b); assert.ok(f.b.knowledge.inspect(next.recordId));
  } finally { await f.close(); }
});

test('two servers merge independent offline knowledge and repeated transfers remain stable', async () => {
  const f = await fixture();
  try {
    const first = capture(f.a, 'A memory from the desktop.'), interpretation = commit(f.a, statement(first, 'Desktop context.'));
    const second = capture(f.b, 'A memory from the laptop.');
    assert.equal(f.exchange(f.a, f.b).added, 2); assert.equal(f.exchange(f.b, f.a).added, 1);
    assert.equal(f.a.knowledge.inspect(second.recordId)?.revisionId, second.revisionId);
    assert.equal(f.b.knowledge.lineage(interpretation.recordId)[0]?.revisionId, first.revisionId);
    const sequenceA = f.a.transfer.summary().sequence, sequenceB = f.b.transfer.summary().sequence;
    assert.equal(f.exchange(f.a, f.b).added, 0); assert.equal(f.exchange(f.b, f.a).added, 0);
    assert.equal(f.a.transfer.summary().sequence, sequenceA); assert.equal(f.b.transfer.summary().sequence, sequenceB);
    assert.equal(f.a.snapshot().messages.length, 0, 'Transferred sources cannot execute as new chat input.');
  } finally { await f.close(); }
});

test('concurrent revisions stay visible and one owner resolution converges without losing history', async () => {
  const f = await fixture();
  try {
    const source = capture(f.a, 'The original context.'), change = statement(source, 'Original understanding.');
    const original = commit(f.a, change); f.exchange(f.a, f.b);
    const left = commit(f.a, { ...change, revisionId: randomUUID(), baseRevisionId: original.revisionId, content: { ...change.content, text: 'Desktop revision.' } as KnowledgeChange['content'] });
    const right = commit(f.b, { ...change, revisionId: randomUUID(), baseRevisionId: original.revisionId, content: { ...change.content, text: 'Laptop revision.' } as KnowledgeChange['content'] });
    f.exchange(f.a, f.b); f.exchange(f.b, f.a);
    assert.equal(f.a.transfer.conflicts().length, 1); assert.equal(f.b.transfer.conflicts().length, 1);
    assert.deepEqual(f.a.transfer.conflicts()[0]?.revisions.map(row => row.revisionId), [left.revisionId, right.revisionId].sort());
    assert.equal(f.a.knowledge.history(change.recordId).length, 3);
    assert.equal(f.a.search.query({ text: 'revision' }).candidates.some(row => row.record.recordId === change.recordId), false);
    f.b.transfer.resolve(change.recordId, right.revisionId); f.exchange(f.b, f.a); f.exchange(f.a, f.b);
    assert.equal(f.a.transfer.conflicts().length, 0); assert.equal(f.b.transfer.conflicts().length, 0);
    assert.equal(f.a.knowledge.inspect(change.recordId)?.revisionId, f.b.knowledge.inspect(change.recordId)?.revisionId);
    assert.equal(f.a.knowledge.history(change.recordId).length, 4);
    const chosen = f.a.knowledge.inspect(change.recordId)!;
    commit(f.a, { ...change, revisionId: randomUUID(), baseRevisionId: chosen.revisionId });
    f.exchange(f.a, f.b); assert.equal(f.b.knowledge.history(change.recordId).length, 5);
  } finally { await f.close(); }
});

test('deletion wins over an old offline snapshot and preserves independent new knowledge', async () => {
  const f = await fixture();
  try {
    const source = capture(f.a, 'Private memory.'), derived = commit(f.a, statement(source, 'Private interpretation.'));
    f.exchange(f.a, f.b);
    const stale = join(f.root, 'stale.sqlite'); f.b.transfer.writeSnapshot(stale);
    const plan = f.a.deletionPlan([source.recordId]); f.a.eraseKnowledge(randomUUID(), [source.recordId], plan.fingerprint);
    const independent = capture(f.b, 'Keep the laptop update.');
    f.exchange(f.a, f.b); f.exchange(f.b, f.a); f.a.transfer.mergeSnapshot(stale, join(f.root, 'assets'));
    assert.equal(f.a.knowledge.inspect(source.recordId), undefined); assert.equal(f.b.knowledge.inspect(derived.recordId), undefined);
    assert.ok(f.a.knowledge.inspect(independent.recordId)); assert.ok(f.b.knowledge.inspect(independent.recordId));
    const snapshot = join(f.root, 'erased.sqlite'); f.a.transfer.writeSnapshot(snapshot);
    const exported = new Database(snapshot, { readonly: true });
    try { assert.equal(exported.prepare("SELECT 1 FROM revisions WHERE value LIKE '%Private%' LIMIT 1").get(), undefined); } finally { exported.close(); }
  } finally { await f.close(); }
});

test('experience transfers retain evidence without creating a runnable task on the other server', async () => {
  const f = await fixture();
  try {
    const taskId = randomUUID(); f.a.work.apply({ commandId: randomUUID(), taskId, kind: 'start', model: 'fixture', goal: 'Do a local task.' });
    const claim = f.a.work.claim([])!; f.a.work.advance(claim, 'completed', null, null);
    const experience = f.a.experience.capture(f.a.work.task(taskId)!)!;
    f.exchange(f.a, f.b);
    assert.equal(f.b.knowledge.inspect(experience.recordId)?.content.kind, 'experience'); assert.equal(f.b.work.task(taskId), undefined);
    const old = f.b.knowledge.inspect(experience.recordId)!;
    assert.equal(old.content.kind, 'experience');
    if (old.content.kind === 'experience') commit(f.b, { recordId: old.recordId, revisionId: randomUUID(), baseRevisionId: old.revisionId, content: { ...old.content, summary: 'Reviewed transferred experience.' }, links: old.links });
    f.exchange(f.b, f.a); assert.equal(f.a.knowledge.history(experience.recordId).length, 2);
  } finally { await f.close(); }
});
