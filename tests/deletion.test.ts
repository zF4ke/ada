import { test } from 'node:test';
import assert from 'node:assert/strict';
import Database from 'better-sqlite3';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../apps/server/src/store.ts';
import { KnowledgeDeletion } from '../apps/server/src/knowledge/deletion.ts';
import type { KnowledgeRevision } from '../packages/protocol/src/knowledge.ts';
import { mergeEvent, type Snapshot } from '../packages/protocol/src/index.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { Checkpoints } from '../apps/server/src/checkpoints.ts';
import { finishKnowledgeErasure } from '../apps/server/src/knowledge/erasure.ts';
import { startServer } from '../apps/server/src/http.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import { retainWorkspaceAsset } from '../apps/server/src/work/assets.ts';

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

test('deletion recovers pre-receipt compacted model exposure from explicit identities without matching prose', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada deletion ')), path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path);
  try {
    const secret = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'private old canary 957' } });
    const create = (goal: string) => store.work.apply({ commandId: randomUUID(), kind: 'start', taskId: randomUUID(), goal, model: 'fixture' })[0]!;
    const exposed = create('Finish one fixture.'), claim = store.work.claim()!;
    assert.equal(claim.taskId, exposed.id);
    const attempt = store.work.admit(claim, { id: randomUUID(), effectKey: 'old-model-call', adapter: 'model', resources: [],
      request: { messages: [{ role: 'tool', content: JSON.stringify({ recordId: secret.recordId, revisionId: secret.revisionId, text: secret.content.kind === 'source' ? secret.content.text : '' }) }] } }, randomUUID()).attempt;
    store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'succeeded', released: true, result: {} });
    store.work.advance(claim, 'completed', { messages: [], result: { summary: 'Finished.' } }, null);
    const unrelated = create(`Plain prose mentions ${secret.recordId}.`);
    store.close(); store = new ConversationStore(path);
    const plan = store.deletionPlan([secret.recordId]);
    assert.ok(plan.taskIds.includes(exposed.id)); assert.ok(!plan.taskIds.includes(unrelated.id));
    store.eraseKnowledge(randomUUID(), [secret.recordId], plan.fingerprint);
    const db = new Database(path, { readonly: true });
    try { assert.equal((db.prepare("SELECT count(*) AS n FROM operation WHERE instr(request,'private old canary 957')>0").get() as { n: number }).n, 0); }
    finally { db.close(); }
    assert.equal(store.work.task(unrelated.id)?.goal, unrelated.goal);
  } finally {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada deletion '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('live deletion quiesces and restarts the runtime while preserving retry identity and later capture', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada deletion ')), server = await startServer(directory);
  try {
    const base = `http://127.0.0.1:${server.connection.port}`, headers = { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' };
    const post = (path: string, value: unknown) => fetch(`${base}${path}`, { method: 'POST', headers, body: JSON.stringify(value) });
    const command = { version: 1, conversationId: 'main', commandId: randomUUID(), content: 'Delete this captured source.' };
    assert.equal((await post('/v1/input', command)).status, 200);
    const record = await (await fetch(`${base}/v1/knowledge/input?id=${command.commandId}`, { headers })).json() as { source: { recordId: string } };
    const roots = [record.source.recordId];
    const preview = await post('/v1/knowledge/deletion/plan', { roots }); assert.equal(preview.status, 200);
    const plan = await preview.json() as { fingerprint: string; records: number }; assert.equal(plan.records, 1);
    const request = { id: randomUUID(), roots, fingerprint: plan.fingerprint };
    const erased = await post('/v1/knowledge/deletion/erase', request); assert.equal(erased.status, 200);
    const result = await erased.json() as { complete: boolean }; assert.equal(result.complete, true);
    assert.deepEqual(await (await post('/v1/knowledge/deletion/erase', request)).json(), result);
    const replay = await post('/v1/input', command); assert.equal((await replay.json() as { deleted: boolean }).deleted, true);
    assert.equal((await post('/v1/input', { ...command, commandId: randomUUID(), content: 'A later independent source.' })).status, 200);
    const snapshot = await (await fetch(`${base}/v1/conversation`, { headers })).json() as Snapshot;
    assert.equal(snapshot.messages.length, 1); assert.equal(snapshot.messages[0]?.content, 'A later independent source.');
  } finally {
    await server.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada deletion '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('erasure follows consumed peer evidence after recipient context compaction and restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada deletion ')), path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path); const db = new Database(path);
  try {
    const original = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Private sender evidence.' } });
    const create = (goal: string, parent?: { id: string; revision: number }) => store.work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal, model: 'fixture', parent })[0]!;
    const parent = create('Coordinate'), parentClaim = store.work.claim()!;
    const first = create('First child', { id: parent.id, revision: parentClaim.revision });
    const second = create('Second child', { id: parent.id, revision: parentClaim.revision });
    const claim = store.work.claim()!, recipient = claim.taskId === first.id ? second : first;
    const untouched = create('Untouched child', { id: parent.id, revision: parentClaim.revision });
    db.prepare('INSERT INTO knowledge_offer VALUES(?,?,?,?,?)').run(randomUUID(), claim.taskId, claim.revision,
      JSON.stringify({ recordId: original.recordId }), new Date().toISOString());
    const attempt = store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'send_task_message', resources: [],
      request: { taskId: recipient.id, revision: recipient.revision, parentRevision: parentClaim.revision, message: 'Private sender evidence.' } }, randomUUID()).attempt;
    store.work.coordinate(claim, attempt.id);
    store.work.coordination(recipient.id, 0, false);
    db.prepare('UPDATE task SET continuation=? WHERE task_id=?').run(JSON.stringify({ result: { summary: 'Derived private sender evidence.', files: [] } }), recipient.id);
    store.close(); store = new ConversationStore(path); store.work.recover();
    const plan = store.deletionPlan([original.recordId]);
    assert.ok(plan.taskIds.includes(claim.taskId)); assert.ok(plan.taskIds.includes(recipient.id));
    assert.ok(!plan.taskIds.includes(parent.id)); assert.ok(!plan.taskIds.includes(untouched.id));
    store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    assert.equal(store.work.task(recipient.id)?.goal, 'Deleted context');
    assert.ok(!JSON.stringify(store.work.task(recipient.id)?.continuation).includes('Private'));
    assert.equal(store.work.task(untouched.id)?.goal, 'Untouched child');
  } finally {
    db.close(); store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada deletion '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('task erasure removes workspace copies after restart without removing unrelated workspaces', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada deletion ')), path = join(directory, 'ada.sqlite');
  let persistence = new Persistence(path); await persistence.ready;
  try {
    const owner = randomUUID(), task = randomUUID(), other = randomUUID(), signal = new AbortController().signal;
    await persistence.accept({ version: 1, conversationId: 'main', commandId: owner, content: 'Retain my private fixture.' });
    await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId: task, sourceCommandId: owner, goal: 'Retain fixture.', model: 'fixture' });
    const workspace = new WorkspaceFiles(join(directory, 'workspaces', task)), unrelated = new WorkspaceFiles(join(directory, 'workspaces', other));
    await workspace.initialize(); await unrelated.initialize();
    await workspace.write('private.txt', 'workspace private canary 812', null, signal);
    await unrelated.write('keep.txt', 'unrelated retained bytes', null, signal);
    await retainWorkspaceAsset(persistence, directory, workspace, task, { path: 'private.txt', purpose: 'Private fixture.' }, signal, async () => true);
    const source = await persistence.knowledge('input', owner); assert.ok(source);
    const plan = await persistence.deletionPlan([source.source.recordId]), deletion = randomUUID();
    await persistence.eraseKnowledge(deletion, plan.roots, plan.fingerprint);
    await persistence.close(); persistence = new Persistence(path); await persistence.ready;
    assert.deepEqual(await finishKnowledgeErasure(persistence, directory), [{ id: deletion, complete: true }]);
    await assert.rejects(readFile(join(workspace.root, 'private.txt')));
    assert.equal(await readFile(join(unrelated.root, 'keep.txt'), 'utf8'), 'unrelated retained bytes');
  } finally { await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('managed file deletion resumes after reopening storage and new checkpoints exclude erased assets', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada deletion ')), path = join(directory, 'ada.sqlite');
  let persistence = new Persistence(path); await persistence.ready;
  try {
    const source = { kind: 'source' as const, origin: 'import' as const, text: 'Imported private attachment.', external: { namespace: 'private-fixture', id: 'original-1' } };
    const original = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source });
    const asset = await new KnowledgeAssets(directory, persistence).stage(Buffer.from('PrivateAttachmentBytes'));
    await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'asset', ...asset, mediaType: 'text/plain', name: 'Private attachment', purpose: 'Original fixture bytes.' },
      links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId }] }] });
    const savedCopies = new Checkpoints(directory, persistence, 'fixture'), before = await savedCopies.create();
    await savedCopies.pin(before.id, true); // Keep this historical copy under the one-automatic-checkpoint policy.
    const plan = await persistence.deletionPlan([original.recordId]), id = randomUUID();
    await persistence.eraseKnowledge(id, plan.roots, plan.fingerprint);
    await assert.rejects(persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source }));
    assert.equal((await persistence.pendingDeletionFiles()).length, 1);
    await persistence.close(); persistence = new Persistence(path); await persistence.ready;
    assert.deepEqual(await finishKnowledgeErasure(persistence, directory), [{ id, complete: true }]);
    assert.equal((await persistence.pendingDeletionFiles()).length, 0);
    await assert.rejects(new KnowledgeAssets(directory, persistence).read(asset.hash, asset.bytes));
    const checkpoints = new Checkpoints(directory, persistence, 'fixture'), after = await checkpoints.create();
    assert.deepEqual(after.assets, []);
    assert.equal((await checkpoints.verify(before.id)).assets.length, 1, 'Prior backup retention must be reported separately from live erasure.');
    assert.equal((await checkpoints.list()).find(point => point.id === before.id)?.deletedRecords, 2);
    assert.equal((await checkpoints.list()).find(point => point.id === after.id)?.deletedRecords, 0);
    await checkpoints.remove(before.id);
    assert.ok(!(await checkpoints.list()).some(point => point.id === before.id));
  } finally {
    await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada deletion '));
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
    const model: ModelAttempt = { id: attempt.id, model: 'fixture', status: 'complete', text: secret, thinking: { text: secret, kind: 'reasoning' }, startedAt: new Date().toISOString(), usage: { inputTokens: 20, outputTokens: 10, cost: .01, accounting: 'observed' } };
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
    assert.equal(store.modelAttempt(model.id)?.thinking, undefined);
    store.saveModelAttempt({ ...model, usage: { ...model.usage, cost: .02 } });
    assert.equal(store.modelAttempt(model.id)?.text, ''); assert.equal(store.modelAttempt(model.id)?.usage.cost, .02);
    assert.equal(store.modelAttempt(model.id)?.thinking, undefined);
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
    assert.throws(() => store.work.apply({ commandId: randomUUID(), taskId: randomUUID(), kind: 'start', goal: 'Replay deleted input', model: 'fixture', sourceCommandId: command.commandId }), /source was deleted/);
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


test('partial source deletion permits fresh interpretation from surviving evidence without reviving erased context', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada partial deletion ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  try {
    const capture = (text: string) => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text } });
    const privateSource = capture('Private background that must disappear.'), surviving = capture('Public result: the telescope passed calibration.');
    const derive = (text: string, sources: KnowledgeRevision[]) => store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{
      recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'inference', text, uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
      links: sources.map(source => ({ role: 'derived_from' as const, recordId: source.recordId, revisionId: source.revisionId })),
    }] })[0]!;
    const old = derive('Combined private background and public calibration result.', [privateSource, surviving]);
    store.search.synchronize();
    const plan = store.deletionPlan([privateSource.recordId]);
    assert.ok(plan.records.some(record => record.recordId === old.recordId));
    assert.ok(!plan.records.some(record => record.recordId === surviving.recordId));
    store.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    assert.equal(store.knowledge.inspect(old.recordId), undefined);
    assert.ok(store.knowledge.inspect(surviving.recordId));
    assert.throws(() => derive('Reuse old context', [old]), /deleted/);
    const fresh = derive('The telescope calibration succeeded.', [surviving]);
    store.search.synchronize();
    const results = store.search.query({ text: 'telescope calibration' });
    assert.ok(JSON.stringify(results).includes(fresh.recordId));
    assert.ok(!JSON.stringify(results).includes(privateSource.recordId));
    assert.ok(!JSON.stringify(results).includes('Private background'));
    assert.deepEqual(store.knowledge.inspect(fresh.recordId)?.links.map(link => link.recordId), [surviving.recordId]);
  } finally {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada partial deletion '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
