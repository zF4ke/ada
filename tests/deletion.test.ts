import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../apps/server/src/store.ts';
import { KnowledgeDeletion } from '../apps/server/src/knowledge/deletion.ts';
import type { KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';
import { mergeEvent, type Snapshot } from '../packages/protocol/src/index.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

test('deletion follows derivative chains and exposed task context without deleting unrelated original sources', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada deletion ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), db = new Database(path), deletion = new KnowledgeDeletion(db);
  const source = (text: string) => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } });
  const derive = (record: KnowledgeRevision) => store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { kind: 'statement', mode: 'inference', text: 'A contextual interpretation.', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
    links: [{ role: 'derived_from', recordId: record.recordId, revisionId: record.revisionId }] }] })[0]!;
  try {
    const original = source('Original private note.'), unrelated = source('Independent original note.');
    const first = derive(original), second = derive(first);
    const taskId = randomUUID(); store.work.apply({ commandId: randomUUID(), kind: 'start', taskId, goal: 'Use the note', model: 'fixture' });
    db.prepare('INSERT INTO knowledge_offer VALUES(?,?,?,?,?)').run(randomUUID(), taskId, 1, JSON.stringify({ evidence: JSON.stringify({ recordId: original.recordId, revisionId: original.revisionId }) }), new Date().toISOString());
    const plan = deletion.plan([original.recordId]);
    assert.deepEqual(new Set(plan.records.map(row => row.recordId)), new Set([original.recordId, first.recordId, second.recordId]));
    assert.deepEqual(plan.taskIds, [taskId]);
    assert.ok(store.knowledge.inspect(unrelated.recordId)); assert.ok(store.knowledge.inspect(original.recordId), 'Planning does not erase anything.');
    assert.equal(deletion.plan([original.recordId, original.recordId]).fingerprint, plan.fingerprint);
    store.work.apply({ commandId: randomUUID(), kind: 'stop', taskId, revision: 1 });
    assert.notEqual(deletion.plan([original.recordId]).fingerprint, plan.fingerprint);
    assert.throws(() => deletion.plan([randomUUID()]), /no longer exists/);
    assert.throws(() => deletion.erase(randomUUID(), [original.recordId], plan.fingerprint, store.work), /scope changed/);
    const current = store.deletionPlan([original.recordId]), deletionId = randomUUID();
    assert.deepEqual(store.eraseKnowledge(deletionId, [original.recordId], current.fingerprint), current);
    assert.deepEqual(store.eraseKnowledge(deletionId, [original.recordId], current.fingerprint), current);
    assert.equal(store.knowledge.inspect(original.recordId), undefined); assert.equal(store.knowledge.inspect(second.recordId), undefined);
    assert.ok(store.knowledge.inspect(unrelated.recordId));
    assert.equal(store.work.task(taskId)?.goal, 'Deleted context');
    assert.throws(() => store.work.apply({ commandId: randomUUID(), kind: 'resume', taskId, revision: store.work.task(taskId)!.revision }), /deleted context/);
    assert.equal((db.prepare('SELECT inline_text AS text FROM payload WHERE payload_id=(SELECT content_payload_id FROM knowledge_revision WHERE revision_id=?)').get(original.revisionId) as { text: string | null }).text, null);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  } finally {
    db.close(); store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada deletion '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('erasure rolls back on failure and late results preserve accounting without restoring text', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada deletion ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), db = new Database(path);
  try {
    const commandId = randomUUID(), secret = 'RetainedPrivateEvidenceToErase';
    store.accept({ version: 1, conversationId: 'main', commandId, content: secret });
    const source = store.knowledge.input(commandId)!.source, taskId = randomUUID();
    store.work.apply({ kind: 'start', commandId: randomUUID(), taskId, sourceCommandId: commandId, goal: secret, model: 'fixture' });
    const claim = store.work.claim([])!;
    const attempt = store.work.admit(claim, { id: randomUUID(), effectKey: 'model:fixture', adapter: 'model', request: { content: secret }, resources: [] }, randomUUID()).attempt;
    const model: ModelAttempt = { id: attempt.id, model: 'fixture', status: 'complete', text: secret, startedAt: new Date().toISOString(), usage: { inputTokens: 20, outputTokens: 10, cost: .01, accounting: 'observed' } };
    store.beginModelAttempt(model, 'fixture');
    store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'succeeded', released: true, result: model });
    store.work.advance(claim, 'completed', { messages: [{ content: secret }] }, null);
    const plan = store.deletionPlan([source.recordId]), id = randomUUID();
    db.exec("CREATE TRIGGER fail_erasure BEFORE UPDATE ON payload BEGIN SELECT RAISE(ABORT,'Injected erasure failure'); END");
    assert.throws(() => store.eraseKnowledge(id, plan.roots, plan.fingerprint), /Injected erasure failure/);
    assert.equal(store.work.task(taskId)?.goal, secret); assert.ok(store.knowledge.inspect(source.recordId));
    assert.equal(db.prepare('SELECT 1 FROM knowledge_deletion_job WHERE deletion_id=?').get(id), undefined);
    db.exec('DROP TRIGGER fail_erasure');
    store.eraseKnowledge(id, plan.roots, plan.fingerprint);
    store.saveModelAttempt({ ...model, usage: { ...model.usage, cost: .02 } });
    assert.equal(store.modelAttempt(model.id)?.text, ''); assert.equal(store.modelAttempt(model.id)?.usage.cost, .02);
    assert.throws(() => store.beginModelAttempt(model, 'fixture'), /deleted context/);
    store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'succeeded', released: true, result: { text: secret } });
    assert.deepEqual(store.work.attempts(taskId)[0]?.result, { erased: true });
    assert.equal(store.experience.inspect(taskId).unavailable, true);
    assert.ok(!JSON.stringify(store.events(0)).includes(secret));
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  } finally {
    db.close(); store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada deletion '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('deleted input receipts, old events and interpretation retries cannot resurrect the source', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada deletion '));
  const store = new ConversationStore(join(directory, 'ada.sqlite'));
  try {
    const command = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'A source to remove completely.' };
    const accepted = store.accept(command), before = store.snapshot();
    const source = store.knowledge.input(command.commandId)!.source;
    store.search.synchronize();
    const plan = store.deletionPlan([source.recordId]); store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    const snapshot = store.snapshot(); assert.equal(snapshot.messages.length, 0); assert.deepEqual(snapshot.deletedInputs, [command.commandId]);
    assert.deepEqual(store.accept(command), { ...accepted, content: '', deleted: true });
    assert.equal(store.interpretation.next(), undefined);
    assert.throws(() => store.interpretation.retry(command.commandId), /retained/);
    let replay: Snapshot = before;
    for (const event of store.events(before.sequence)) replay = mergeEvent(replay, event);
    assert.equal(replay.messages.length, 0);
    replay = mergeEvent(replay, accepted); assert.equal(replay.messages.length, 0);
    assert.ok(!JSON.stringify(store.events(0)).includes(command.content));
    assert.ok(!JSON.stringify(store.search.query({ text: command.content })).includes(command.content));
  } finally {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada deletion '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
