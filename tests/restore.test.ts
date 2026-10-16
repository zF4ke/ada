import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../apps/server/src/store.ts';
import { CheckpointRestoration } from '../apps/server/src/restore.ts';
import { KnowledgeStore } from '../apps/server/src/knowledge/store.ts';
import { startServer } from '../apps/server/src/http.ts';
import type { KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';
import { createDataKey, forgetDataKey } from '../packages/security/src/data-key.ts';
import { openDatabase } from '../apps/server/src/security/database.ts';

async function fixture(encrypted = false) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada restore ')), path = join(directory, 'ada.sqlite');
  if (encrypted) { const key = await createDataKey(directory); key.fill(0); }
  const store = new ConversationStore(path), db = openDatabase(path);
  // Domain writes and restoration must share the same transaction connection.
  const knowledge = new KnowledgeStore(db);
  const recovery = new CheckpointRestoration(db, knowledge);
  return { directory, store, db, recovery,
    source(text: string) { const command = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: text }; store.accept(command); return store.knowledge.input(command.commandId)!.source; },
    statement(source: KnowledgeRevision, text: string, previous?: KnowledgeRevision) {
      return store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: previous?.recordId ?? randomUUID(), revisionId: randomUUID(), baseRevisionId: previous?.revisionId ?? null,
        content: { kind: 'statement', mode: 'inference', text, uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
        links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId }] }] })[0]!;
    },
    async close() { db.close(); store.close(); forgetDataKey(directory); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada restore ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); },
  };
}

for (const encrypted of process.platform === 'win32' ? [false, true] : [false]) test(`restore retains newer input, corrections, explicit stops, effect observations and deletion tombstones${encrypted ? ' in encrypted storage' : ''}`, async () => {
  const f = await fixture(encrypted);
  try {
    const original = f.source('Original instructions.'), erased = f.source('Later delete this private source.');
    const first = f.statement(original, 'Original interpretation.'), corrected = f.statement(original, 'Earlier understanding.');
    const deletedMeaning = f.statement(erased, 'Private interpretation.');
    const taskId = randomUUID(); f.store.work.apply({ commandId: randomUUID(), taskId, kind: 'start', goal: 'An explicit task', model: 'fixture' });
    const path = join(f.directory, 'point.sqlite'); await f.store.backup(path);
    const claim = f.store.work.claim()!;
    const effect = f.store.work.admit(claim, { id: randomUUID(), effectKey: 'external:once', adapter: 'fixture', request: { action: 'Observed external effect' }, resources: [] }, randomUUID()).attempt;
    f.store.work.markSent(claim, effect.id);
    f.store.work.observe({ id: randomUUID(), attemptId: effect.id, outcome: 'succeeded', released: true, result: { confirmation: 'completed-once' } });
    const second = f.statement(original, 'A bad later change.', first), withdrawn = f.statement(original, 'A bad new inference.');
    const later = f.source('A later correction from the owner.');
    const correction = f.statement(later, 'Updated understanding from new evidence.', corrected);
    f.store.work.apply({ commandId: randomUUID(), taskId, kind: 'stop', revision: f.store.work.task(taskId)!.revision });
    f.store.work.abandon(claim);
    const deletion = f.store.deletionPlan([erased.recordId]); f.store.eraseKnowledge(randomUUID(), deletion.roots, deletion.fingerprint);
    const before = f.store.snapshot(), checkpointId = randomUUID(), id = randomUUID();
    const result = f.recovery.restore(id, checkpointId, path);
    assert.equal(result.restored, 1); assert.equal(result.withdrawn, 1); assert.equal(result.newerInputs, 1);
    assert.deepEqual(f.recovery.restore(id, checkpointId, path), result);
    const restored = f.store.knowledge.inspect(first.recordId)!;
    assert.equal(restored.content.kind === 'statement' && restored.content.text, 'Original interpretation.');
    assert.equal(restored.number, 3); assert.equal(restored.baseRevisionId, second.revisionId);
    assert.equal(f.store.knowledge.inspect(corrected.recordId)?.revisionId, correction.revisionId);
    assert.equal(f.store.knowledge.inspect(withdrawn.recordId), undefined);
    assert.equal(f.store.knowledge.inspect(erased.recordId), undefined); assert.equal(f.store.knowledge.inspect(deletedMeaning.recordId), undefined);
    assert.equal(f.store.work.task(taskId)?.intent, 'stop'); assert.equal(f.store.work.task(taskId)?.status, 'stopped');
    assert.deepEqual(f.store.work.attempt(effect.id)?.result, { confirmation: 'completed-once' });
    assert.equal(f.store.work.attempt(effect.id)?.outcome, 'succeeded');
    assert.equal(f.store.work.claim(), undefined);
    assert.deepEqual(f.store.snapshot(), before);
    assert.ok(f.store.knowledge.inspect(later.recordId));
    f.store.search.synchronize();
    assert.ok(!JSON.stringify(f.store.search.query({ text: 'bad' })).includes('A bad'));
    assert.deepEqual(f.db.pragma('foreign_key_check'), []);
    assert.throws(() => f.recovery.restore(id, randomUUID(), path), /another checkpoint/);
    assert.equal(f.statement(original, 'A legitimate new revision.', restored).number, 4);
  } finally { await f.close(); }
});

test('restore is atomic when a revision write fails and refuses another history', async () => {
  const f = await fixture(), other = await fixture();
  try {
    const source = f.source('Evidence.'), first = f.statement(source, 'Before.');
    const path = join(f.directory, 'point.sqlite'); await f.store.backup(path);
    const after = f.statement(source, 'After.', first);
    f.db.exec("CREATE TRIGGER reject_restore BEFORE INSERT ON knowledge_revision BEGIN SELECT RAISE(ABORT,'injected failure'); END");
    const id = randomUUID(); assert.throws(() => f.recovery.restore(id, randomUUID(), path), /injected failure/);
    assert.equal(f.recovery.receipt(id), undefined); assert.equal(f.store.knowledge.inspect(first.recordId)?.revisionId, after.revisionId);
    f.db.exec('DROP TRIGGER reject_restore');
    other.source('Unrelated database.');
    assert.throws(() => other.recovery.restore(randomUUID(), randomUUID(), path), /different memory history/);
  } finally { await f.close(); await other.close(); }
});

test('authenticated restore verifies a safety copy, restarts services and deduplicates the owner request', async () => {
  const f = await fixture();
  const source = f.source('Evidence for the retained interpretation.'), first = f.statement(source, 'Before the bad change.');
  const server = await startServer(f.directory);
  try {
    const base = `http://127.0.0.1:${server.connection.port}`, headers = { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' };
    const post = (path: string, value: unknown) => fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(value) });
    const checkpointId = randomUUID(); assert.equal((await post('/v1/checkpoints', { id: checkpointId })).status, 200);
    f.statement(source, 'Bad change.', first);
    const preview = await post('/v1/checkpoints/restore-preview', { checkpointId }); assert.equal(preview.status, 200);
    assert.equal((await preview.json() as { restored: number }).restored, 1);
    const request = { id: randomUUID(), checkpointId };
    assert.equal((await fetch(`${base}/v1/checkpoints/restore`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(request) })).status, 401);
    const response = await post('/v1/checkpoints/restore', request); assert.equal(response.status, 200);
    const result = await response.json(); assert.deepEqual(await (await post('/v1/checkpoints/restore', request)).json(), result);
    assert.equal(f.store.knowledge.inspect(first.recordId)?.number, 3);
    const points = await (await fetch(`${base}/v1/checkpoints`, { headers })).json() as { id: string; pinned: boolean }[];
    assert.equal(points.length, 2); assert.equal(points.find(point => point.id === checkpointId)?.pinned, false);
    assert.equal((await post('/v1/input', { version: 1, conversationId: 'main', commandId: randomUUID(), content: 'Capture after restore.' })).status, 200);
  } finally { await server.close(); await f.close(); }
});
