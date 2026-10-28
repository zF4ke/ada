import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import type { Task, TaskClaim, TaskCommand, OperationRequest, Resource } from '../packages/protocol/src/work.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada work '));
  const path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path);
  return { path, store, work: store.work, async close() {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada work '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}
const start = (goal: string, extras: Partial<Extract<TaskCommand, { kind: 'start' }>> = {}): Extract<TaskCommand, { kind: 'start' }> => ({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal, model: 'fixture', ...extras });
const command = (task: Task, kind: 'stop' | 'pause' | 'resume'): TaskCommand => ({ kind, commandId: randomUUID(), taskId: task.id, revision: task.revision });
const operation = (resources: Resource[] = []): OperationRequest => ({ id: randomUUID(), effectKey: randomUUID(), adapter: 'fixture', request: { text: 'work' }, resources });
const outcome = (attemptId: string, released = true) => ({ id: randomUUID(), attemptId, outcome: 'succeeded' as const, result: { verified: true }, released });

test('hosted source eligibility comes from successful search receipts in the same task', async () => {
  const f = await fixture();
  try {
    const task=f.work.apply(start('Read indexed public sources.'))[0]!,claim=f.work.claim()!;
    const other=f.work.apply(start('Keep task evidence separate.'))[0]!;
    const url='https://publisher.org/article/';
    const search=f.work.admit(claim,{id:randomUUID(),effectKey:'search:eligible',adapter:'web_search',request:{query:'public article',count:2},resources:[]},randomUUID()).attempt;
    assert.deepEqual(f.work.indexedPublicSources(task.id,[url]),[]);
    f.work.observe({...outcome(search.id),result:{provider:'serper',results:[{url}]}});
    assert.deepEqual(f.work.indexedPublicSources(task.id,[url]),[url]);
    assert.deepEqual(f.work.indexedPublicSources(other.id,[url]),[]);
    const failed=f.work.admit(claim,{id:randomUUID(),effectKey:'search:failed',adapter:'web_search',request:{query:'another article',count:2},resources:[]},randomUUID()).attempt;
    f.work.observe({...outcome(failed.id),outcome:'failed',result:{provider:'serper',results:[{url:'https://publisher.org/unverified'}]}});
    assert.deepEqual(f.work.indexedPublicSources(task.id,['https://publisher.org/unverified']),[]);
  } finally { await f.close(); }
});

test('desktop event acknowledgments update only newly acknowledged deliveries', async () => {
  const f = await fixture(), db = new Database(f.path);
  try {
    f.work.apply(start('First synthetic delivery'));
    db.exec('CREATE TABLE acknowledgement_probe(value INTEGER); CREATE TRIGGER count_acknowledgement AFTER UPDATE OF acknowledged ON pending_delivery BEGIN INSERT INTO acknowledgement_probe VALUES(1); END;');
    const cursor = f.store.snapshot().sequence;
    f.store.acknowledgeEvents(cursor);
    const first = (db.prepare('SELECT count(*) AS n FROM acknowledgement_probe').get() as { n: number }).n;
    assert.ok(first > 0);
    f.store.acknowledgeEvents(cursor);
    assert.equal((db.prepare('SELECT count(*) AS n FROM acknowledgement_probe').get() as { n: number }).n, first, 'An already acknowledged delivery must not be rewritten.');
    f.work.apply(start('Later synthetic delivery'));
    f.store.acknowledgeEvents(cursor);
    assert.ok((db.prepare('SELECT count(*) AS n FROM pending_delivery WHERE acknowledged=0').get() as { n: number }).n > 0, 'An old cursor cannot acknowledge a later event.');
  } finally { db.close(); await f.close(); }
});

test('cleanup release checks include every attempt without loading its retained payload', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Preserve resources until every attempt releases.'))[0]!, claim = f.work.claim()!;
    const other = f.work.apply(start('An unrelated task.'))[0]!;
    assert.equal(f.work.allAttemptsReleased(task.id), true);
    const attempt = f.work.admit(claim, operation(), randomUUID()).attempt;
    assert.equal(f.work.allAttemptsReleased(task.id), false);
    assert.equal(f.work.allAttemptsReleased(other.id), true);
    f.work.observe(outcome(attempt.id, false));
    assert.equal(f.work.allAttemptsReleased(task.id), false);
    f.work.observe(outcome(attempt.id, true));
    assert.equal(f.work.allAttemptsReleased(task.id), true);
  } finally { await f.close(); }
});

test('screen acceptance survives recovery and Stop while its capture owns the original resources', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Use the fixture.'))[0]!, claim = f.work.claim()!;
    const attempt = f.work.admit(claim, { ...operation([{ key: 'local', mode: 'write' }]), adapter: 'screen_act' }, randomUUID()).attempt;
    const captureId = randomUUID();
    assert.throws(() => f.work.recordScreenInput(task.id, attempt.id, captureId), /Invalid screen/);
    f.work.markSent(claim, attempt.id);
    f.work.recordScreenInput(task.id, attempt.id, captureId);
    f.work.recordScreenInput(task.id, attempt.id, captureId);
    assert.throws(() => f.work.recordScreenInput(task.id, attempt.id, randomUUID()), /cannot change/);
    f.work.apply(command(f.work.task(task.id)!, 'stop'));
    f.work.recover();
    const retained = f.work.attempt(attempt.id)!;
    assert.equal(retained.outcome, 'uncertain'); assert.equal(retained.released, false);
    assert.deepEqual(retained.result, { accepted: true, effectMayHaveOccurred: true, goalVerified: false, capture: { status: 'pending', attemptId: captureId } });
    f.work.observe({ ...outcome(attempt.id), result: { ...retained.result as object, capture: { status: 'unavailable', attemptId: captureId } } });
    assert.equal(f.work.task(task.id)?.intent, 'stop'); assert.equal(f.work.task(task.id)?.status, 'stopped');
    assert.equal(f.work.attempts(task.id).length, 1, 'Recovery records the existing input instead of admitting a retry.');
  } finally { await f.close(); }
});

test('explicitly linked owner tasks coordinate across roots without exposing unrelated work', async () => {
  const f = await fixture();
  try {
    const recipient = f.work.apply(start('Implement Markdown.'))[0]!;
    const sender = f.work.apply(start(`Fix UI and coordinate integration with task ${recipient.id}.`))[0]!;
    const unrelated = f.work.apply(start('Unrelated private work.'))[0]!;
    const claims = [f.work.claim()!, f.work.claim()!, f.work.claim()!];
    const claim = claims.find(item => item.taskId === sender.id)!;
    const family = f.work.coordination(sender.id);
    assert.ok(family.tasks.some(item => item.id === recipient.id), 'Explicit related root work must be inspectable for coordination.');
    assert.ok(Array.isArray(family.tasks.find(item => item.id === recipient.id)?.progress));
    assert.ok(!family.tasks.some(item => item.id === unrelated.id));
    assert.ok(f.work.coordination(recipient.id).tasks.some(item => item.id === sender.id));
    const send = (targetId = recipient.id) => f.work.admit(claim, { ...operation(), adapter: 'send_task_message', request: {
      taskId: targetId, revision: f.work.task(targetId)!.revision, parentRevision: f.work.task(sender.id)!.revision,
      message: 'UI candidate is ready; inspect its source and preserve your Markdown changes.' } }, randomUUID()).attempt;
    const sent = send(), result = f.work.coordinate(claim, sent.id);
    assert.equal(result.outcome, 'succeeded');
    const messages = f.work.coordination(recipient.id).messages;
    assert.equal(messages.length, 1); assert.equal(messages[0]?.fromTaskId, sender.id);
    assert.equal(f.work.coordination(unrelated.id).messages.length, 0);
    const wrong = send(unrelated.id); assert.throws(() => f.work.coordinate(claim, wrong.id), /family|related/);
    f.work.observe({ ...outcome(wrong.id), outcome: 'failed' });
    f.work.apply(command(f.work.task(recipient.id)!, 'pause'));
    const paused = send(); assert.throws(() => f.work.coordinate(claim, paused.id), /paused/);
    f.work.observe({ ...outcome(paused.id), outcome: 'failed' });
    assert.equal(f.work.task(recipient.id)?.intent, 'pause');
    f.work.apply({ kind: 'steer', taskId: unrelated.id, commandId: randomUUID(), revision: f.work.task(unrelated.id)!.revision, goal: 'Unrelated private work.' });
    assert.ok(!f.work.coordination(sender.id).tasks.some(item => item.id === unrelated.id));
  } finally { await f.close(); }
});

test('task progress does not show an old model failure as an ongoing retry', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Continue after a recovered model error.'))[0]!, claim = f.work.claim()!;
    const first = f.work.admit(claim, { ...operation(), adapter: 'model' }, randomUUID()).attempt;
    f.work.observe({ id: randomUUID(), attemptId: first.id, outcome: 'failed', released: true, retryAt: new Date(Date.now() + 60000).toISOString(), result: { text: '' } });
    assert.ok(f.work.progress(task.id).some(item => item.state === 'retrying'));
    const next = f.work.admit(claim, { ...operation(), adapter: 'model' }, randomUUID()).attempt;
    f.work.observe({ ...outcome(next.id), result: { text: '' } });
    assert.ok(!f.work.progress(task.id).some(item => item.state === 'retrying'), 'A later successful call supersedes the old retry indicator.');
    const pending = f.work.admit(claim, { ...operation(), adapter: 'model' }, randomUUID()).attempt;
    assert.ok(f.work.progress(task.id).some(item => item.state === 'active'));
    f.work.apply(command(f.work.task(task.id)!, 'pause'));
    assert.ok(!f.work.progress(task.id).some(item => item.state === 'active' || item.state === 'retrying'));
    f.work.observe({ id: randomUUID(), attemptId: pending.id, outcome: 'cancelled', released: true, result: null });
  } finally { await f.close(); }
});

test('a dispatched shell shows active work after file milestones without exposing its command', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Check the build.'))[0]!, claim = f.work.claim()!;
    const patch = f.work.admit(claim, { ...operation(), adapter: 'apply_patch' }, randomUUID()).attempt;
    f.work.observe(outcome(patch.id));
    const shell = f.work.admit(claim, { ...operation(), adapter: 'run_shell', request: { script: 'SECRET_COMMAND_TOKEN' } }, randomUUID()).attempt;
    assert.ok(!f.work.progress(task.id).some(item => item.state === 'active'));
    f.work.markSent(claim, shell.id);
    const progress = f.work.progress(task.id);
    assert.equal(progress[0]?.text, 'Running a command'); assert.equal(progress[0]?.state, 'active');
    assert.ok(progress.some(item => item.text === 'Patched files' && item.state === 'done'));
    assert.ok(!JSON.stringify(progress).includes('SECRET_COMMAND_TOKEN'));
    f.work.observe({ ...outcome(shell.id), outcome: 'cancelled' });
    assert.ok(!f.work.progress(task.id).some(item => item.state === 'active' || item.text === 'Ran a command'));
  } finally { await f.close(); }
});

test('a yielded owned exec remains active until its terminal receipt, and a new model call supersedes milestones', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Monitor the owned build.'))[0]!, claim = f.work.claim()!;
    const shell = f.work.admit(claim, { ...operation(), adapter: 'exec_command' }, randomUUID()).attempt;
    f.work.markSent(claim, shell.id);
    f.work.observe({ ...outcome(shell.id, false), result: { session: { id: shell.id, state: 'running' } } });
    assert.ok(f.work.progress(task.id).some(item => item.text === 'Running a command' && item.state === 'active'));
    assert.ok(!f.work.progress(task.id).some(item => item.text === 'Ran a command' && item.state === 'done'));
    const explanation = f.work.admit(claim, { ...operation(), adapter: 'model' }, randomUUID()).attempt;
    f.work.observe({ ...outcome(explanation.id), result: { text: 'Analyzing the running build.' } });
    assert.equal(f.work.progress(task.id)[0]?.text, 'Running a command', 'A newer completed narrative must not hide an older live process.');
    assert.equal(f.work.progress(task.id)[0]?.state, 'active');
    f.work.observe({ ...outcome(shell.id), result: { session: { id: shell.id, state: 'exited' }, exitCode: 0 } });
    assert.ok(!f.work.progress(task.id).some(item => item.state === 'active'));
    assert.ok(f.work.progress(task.id).some(item => item.text === 'Ran a command' && item.state === 'done'));
    f.work.admit(claim, { ...operation(), adapter: 'model' }, randomUUID());
    assert.equal(f.work.progress(task.id)[0]?.text, 'Thinking');
    assert.equal(f.work.progress(task.id)[0]?.state, 'active');
    f.work.apply(command(f.work.task(task.id)!, 'pause'));
    assert.ok(!f.work.progress(task.id).some(item => item.state === 'active' || item.state === 'retrying'));
  } finally { await f.close(); }
});

for (const control of ['pause', 'stop'] as const) test(`dispatched file patches have concrete active labels and ${control} removes live shell active status`, async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Patch and check.'))[0]!, claim = f.work.claim()!;
    const patch = f.work.admit(claim, { ...operation(), adapter: 'apply_patch' }, randomUUID()).attempt;
    f.work.markSent(claim, patch.id);
    assert.ok(f.work.progress(task.id).some(item => item.text === 'Patching files' && item.state === 'active'));
    f.work.observe(outcome(patch.id));
    const shell = f.work.admit(claim, { ...operation(), adapter: 'exec_command' }, randomUUID()).attempt;
    f.work.markSent(claim, shell.id);
    f.work.observe({ ...outcome(shell.id, false), result: { session: { id: shell.id, state: 'running' } } });
    f.work.apply(command(f.work.task(task.id)!, control));
    assert.ok(!f.work.progress(task.id).some(item => item.state === 'active'));
    assert.ok(!f.work.progress(task.id).some(item => item.text === 'Ran a command'));
  } finally { await f.close(); }
});

test('an accepted runtime update request is not described as already applied', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Request an app update.'))[0]!, claim = f.work.claim()!;
    const request = f.work.admit(claim, { ...operation(), adapter: 'request_runtime_change' }, randomUUID()).attempt;
    f.work.observe({ ...outcome(request.id), result: { accepted: true } });
    assert.ok(f.work.progress(task.id).some(item => item.text === 'Requested an app update' && item.state === 'done'));
    assert.ok(!f.work.progress(task.id).some(item => /applied/i.test(item.text)));
  } finally { await f.close(); }
});

test('live shell progress remains visible beyond the recent completed-operation window', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Keep observing a long command.'))[0]!, claim = f.work.claim()!;
    const shell = f.work.admit(claim, { ...operation(), adapter: 'exec_command' }, randomUUID()).attempt;
    f.work.markSent(claim, shell.id);
    f.work.observe({ ...outcome(shell.id, false), result: { session: { id: shell.id, state: 'running' } } });
    for (let index = 0; index < 81; index++) {
      const later = f.work.admit(claim, operation(), randomUUID()).attempt;
      f.work.observe(outcome(later.id));
    }
    assert.ok(f.work.progress(task.id).some(item => item.text === 'Running a command' && item.state === 'active'));
    assert.ok(!f.work.progress(task.id).some(item => item.text === 'Ran a command'));
  } finally { await f.close(); }
});

test('Stop settles released uncertain history across restart without resolving it or allowing Resume to replay', async () => {
  const f = await fixture(); let restored: ConversationStore | undefined;
  try {
    const task = f.work.apply(start('Inspect a browser.'))[0]!, claim = f.work.claim()!;
    const attempt = f.work.admit(claim, { ...operation([{ key: 'fixture/browser', mode: 'write' }]), adapter: 'browser_open' }, randomUUID()).attempt;
    f.work.markSent(claim, attempt.id);
    const result = { error: 'The document navigated during observation. Observe again.', effectMayHaveOccurred: true };
    f.work.observe({ ...outcome(attempt.id), outcome: 'uncertain', result });
    assert.equal(f.work.apply(command(f.work.task(task.id)!, 'stop'))[0]?.status, 'stopped');
    assert.equal(f.work.claim(), undefined);
    const raw = new Database(f.path);
    raw.prepare("UPDATE task SET status='recovering',wait_reason='Reconciling previous execution.' WHERE task_id=?").run(task.id);
    raw.close(); f.store.close(); restored = new ConversationStore(f.path); restored.work.recover();
    const stopped = restored.work.task(task.id)!;
    assert.equal(stopped.status, 'stopped'); assert.equal(stopped.intent, 'stop'); assert.equal(stopped.waitReason, null);
    assert.equal(restored.work.attempt(attempt.id)?.outcome, 'uncertain');
    assert.deepEqual(restored.work.attempt(attempt.id)?.result, result);
    assert.equal(restored.work.apply(command(stopped, 'resume'))[0]?.status, 'recovering');
    assert.equal(restored.work.claim(), undefined);
  } finally { restored?.close(); await f.close(); }
});

test('Stop still waits for an unreleased uncertain operation, then settles only after cleanup proof', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Run a command.'))[0]!, claim = f.work.claim()!;
    const attempt = f.work.admit(claim, operation([{ key: 'fixture/local', mode: 'write' }]), randomUUID()).attempt;
    f.work.markSent(claim, attempt.id);
    f.work.observe({ ...outcome(attempt.id, false), outcome: 'uncertain', result: { effectMayHaveOccurred: true } });
    assert.equal(f.work.apply(command(f.work.task(task.id)!, 'stop'))[0]?.status, 'recovering');
    f.work.recover(); assert.equal(f.work.task(task.id)?.status, 'recovering');
    f.work.observe({ ...outcome(attempt.id), outcome: 'uncertain', result: { effectMayHaveOccurred: true, cleanupConfirmed: true } });
    assert.equal(f.work.task(task.id)?.status, 'stopped');
    assert.equal(f.work.attempt(attempt.id)?.outcome, 'uncertain');
  } finally { await f.close(); }
});

test('Stop refuses retained resource claims even for a released receipt, while Pause preserves reconciliation', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Retain unknown effects.'))[0]!, claim = f.work.claim()!;
    const attempt = f.work.admit(claim, operation(), randomUUID()).attempt;
    f.work.observe({ ...outcome(attempt.id), outcome: 'uncertain' });
    assert.equal(f.work.apply(command(f.work.task(task.id)!, 'pause'))[0]?.status, 'recovering');
    const raw = new Database(f.path);
    raw.prepare("INSERT INTO resource_claim VALUES(?,?,?,'reconciling')").run('fixture/stale-claim', attempt.id, 'write'); raw.close();
    assert.equal(f.work.apply(command(f.work.task(task.id)!, 'stop'))[0]?.status, 'recovering');
    f.work.recover(); assert.equal(f.work.task(task.id)?.status, 'recovering');
  } finally { await f.close(); }
});

test('sibling messages preserve ordered provenance, duplicate receipts and parent controls across restart', async () => {
  const f = await fixture();
  try {
    const parent = f.work.apply(start('Coordinate siblings'))[0]!, parentClaim = f.work.claim()!;
    const first = f.work.apply(start('First child', { parent: { id: parent.id, revision: parentClaim.revision } }))[0]!;
    const second = f.work.apply(start('Second child', { parent: { id: parent.id, revision: parentClaim.revision } }))[0]!;
    const claim = f.work.claim()!, sender = f.work.task(claim.taskId)!, recipient = sender.id === first.id ? second : first;
    const send = (target = f.work.task(recipient.id)!) => f.work.admit(claim, { ...operation(), adapter: 'send_task_message', request: { taskId: target.id, revision: target.revision, parentRevision: f.work.task(parent.id)!.revision, message: 'The binary result is ready to verify.' } }, randomUUID()).attempt;
    const attempt = send(), delivered = f.work.coordinate(claim, attempt.id);
    assert.equal(delivered.outcome, 'succeeded'); assert.deepEqual(f.work.coordinate(claim, attempt.id), delivered);
    const inbox = f.work.coordination(recipient.id); assert.equal(inbox.messages.length, 1); assert.equal(inbox.messages[0]?.fromTaskId, sender.id); assert.equal(inbox.messages[0]?.parentId, parent.id);
    assert.equal(f.work.coordination(parent.id).messages.length, 1); assert.equal(f.work.coordination(sender.id).messages.length, 0);
    assert.equal(f.work.coordination(recipient.id, inbox.messages[0]!.cursor).messages.length, 0);
    const unrelated = f.work.apply(start('Unrelated'))[0]!, wrong = send(unrelated); assert.throws(() => f.work.coordinate(claim, wrong.id), /parent task family/);
    f.work.observe({ ...outcome(wrong.id), outcome: 'failed' });
    const stale = send(); f.work.apply(command(f.work.task(recipient.id)!, 'pause')); f.work.apply(command(f.work.task(recipient.id)!, 'resume'));
    assert.throws(() => f.work.coordinate(claim, stale.id), /changed|revision|control|supersed/); f.work.observe({ ...outcome(stale.id), outcome: 'failed' });
    const stopped = send(); f.work.apply(command(f.work.task(parent.id)!, 'stop')); assert.throws(() => f.work.coordinate(claim, stopped.id), /stopped|superseded/);
    f.store.close();
    const restored = new ConversationStore(f.path);
    try { restored.work.recover(); assert.equal(restored.work.coordination(recipient.id).messages.length, 1); assert.equal(restored.work.task(sender.id)?.intent, 'stop'); } finally { restored.close(); }
  } finally { await f.close(); }
});

test('startup requeues legacy rate-limited work but preserves authentication blocks and owner Stop', async () => {
  for (const [code, stop] of [['rate_limited', false], ['authentication', false], ['rate_limited', true], ['codex_usageLimitExceeded', false], ['codex_usageLimitExceeded', true], ['codex_unavailable', false]] as const) {
    const f = await fixture();
    try {
      const task = f.work.apply(start('Wait for provider availability.'))[0]!, claim = f.work.claim()!;
      const attempt = f.work.admit(claim, { ...operation(), adapter: 'model', effectKey: 'model:fixture' }, randomUUID()).attempt;
      f.work.markSent(claim, attempt.id);
      f.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true,
        result: { status: 'failed', startedAt: new Date().toISOString(), ...(code === 'codex_unavailable' ? { error: 'Your Codex allowance is currently exhausted.' } : {}), failure: { code, retryable: false, retryAfterMs: 200 } } });
      f.work.advance(claim, 'waiting', { stage: 'model', step: 'fixture', blocked: true }, 'Provider unavailable.');
      if (stop) f.work.apply(command(f.work.task(task.id)!, 'stop'));
      const retry = code !== 'authentication';
      assert.equal(f.work.recoverRateLimits(), retry && !stop ? 1 : 0);
      assert.equal(f.work.task(task.id)?.status, stop ? 'stopped' : retry ? 'ready' : 'waiting');
      if (retry && !stop) assert.ok(f.work.attempt(attempt.id)?.retryAt);
    } finally { await f.close(); }
  }
});

test('model operations can retry beyond three recorded connection failures', async () => {
  const f = await fixture();
  try {
    f.work.apply(start('Keep working after the network returns.'));
    const claim = f.work.claim()!;
    let attempt = f.work.admit(claim, { ...operation(), adapter: 'model' }, randomUUID()).attempt;
    for (let number = 1; number <= 4; number++) {
      f.work.markSent(claim, attempt.id);
      f.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true,
        result: { status: 'failed', failure: { code: 'connection_lost', retryable: true } }, retryAt: new Date(Date.now() - 1).toISOString() });
      attempt = f.work.retry(claim, attempt.id, randomUUID()).attempt;
      assert.equal(attempt.number, number + 1);
    }
  } finally { await f.close(); }
});

test('a persisted legacy nested task can still message its direct child without creating more depth', async () => {
  const f = await fixture();
  try {
    const root = f.work.apply(start('Outer task'))[0]!, rootClaim = f.work.claim()!;
    const parent = f.work.apply(start('Nested parent', { parent: { id: root.id, revision: rootClaim.revision } }))[0]!;
    const claim = f.work.claim()!; assert.equal(claim.taskId, parent.id);
    assert.throws(()=>f.work.apply(start('New nested child',{parent:{id:parent.id,revision:claim.revision}})),/root/);
    const legacy = f.work.apply(start('Persisted nested child'))[0]!, db = new Database(f.path);
    try { db.prepare('UPDATE task SET parent_task_id=? WHERE task_id=?').run(parent.id,legacy.id); } finally { db.close(); }
    const child = f.work.task(legacy.id)!;
    const attempt = f.work.admit(claim, { ...operation(), adapter: 'send_task_message', request: {
      taskId: child.id, revision: child.revision, parentRevision: claim.revision, message: 'Use this verified observation.' } }, randomUUID()).attempt;
    assert.equal(f.work.coordinate(claim, attempt.id).outcome, 'succeeded');
    assert.equal(f.work.coordination(child.id, 0, false).messages[0]?.fromTaskId, parent.id);
  } finally { await f.close(); }
});

test('runtime switch admission binds the requested target and remains valid only through ordinary progress', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Adopt a verified runtime'))[0]!, claim = f.work.claim()!;
    const request = { target: { id: randomUUID(), hash: 'a'.repeat(64) }, expected: null, mode: 'adopt', reason: 'Observed improvement.' };
    const attempt = f.work.admit(claim, { ...operation(), adapter: 'request_runtime_change', request }, randomUUID()).attempt;
    assert.equal(f.work.runtimeSwitchReady(task.id, attempt.id, request), 'waiting');
    f.work.markSent(claim, attempt.id); f.work.observe(outcome(attempt.id));
    f.work.advance(claim, 'waiting', null, 'Waiting for replacement.');
    assert.equal(f.work.runtimeSwitchReady(task.id, attempt.id, request), 'ready');
    assert.equal(f.work.runtimeSwitchReady(task.id, attempt.id, { ...request, reason: 'A different instruction.' }), 'rejected');
    f.work.apply(command(f.work.task(task.id)!, 'pause'));
    f.work.apply(command(f.work.task(task.id)!, 'resume'));
    assert.equal(f.work.runtimeSwitchReady(task.id, attempt.id, request), 'rejected', 'Resume cannot revive an older queued deployment.');
  } finally { await f.close(); }
});

test('delegation and its receipt commit atomically and recovery cannot duplicate child work', async () => {
  const f = await fixture(), db = new Database(f.path);
  try {
    const parent = f.work.apply(start('Build a report.'))[0]!, claim = f.work.claim()!;
    const attempt = f.work.admit(claim, { ...operation(), adapter: 'delegate_task', request: { goal: 'Check the report references.' } }, randomUUID()).attempt;
    db.exec("CREATE TRIGGER reject_coordination BEFORE INSERT ON operation_observation BEGIN SELECT RAISE(ABORT,'fixture receipt failure'); END");
    assert.throws(() => f.work.coordinate(claim, attempt.id), /receipt failure/);
    assert.equal(f.work.children(parent.id).length, 0); assert.equal(f.work.attempt(attempt.id)?.sentAt, null);
    db.exec('DROP TRIGGER reject_coordination');
    const result = f.work.coordinate(claim, attempt.id);
    assert.equal(result.outcome, 'succeeded'); assert.equal(f.work.children(parent.id).length, 1);
    assert.equal(f.work.snapshot().tasks.find(task => task.parentId === parent.id)?.model, parent.model);
    f.work.recover();
    assert.deepEqual(f.work.coordinate(claim, attempt.id), result);
    assert.equal(f.work.children(parent.id).length, 1); assert.deepEqual(db.pragma('foreign_key_check'), []);
  } finally { db.close(); await f.close(); }
});

test('task history pages exact observations without cross-task access, split Unicode, or native reasoning', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Read retained history'))[0]!, claim = f.work.claim()!;
    const text = '🦉'.repeat(8500), attempts: ReturnType<typeof f.work.admit>['attempt'][] = [];
    for (let i = 0; i < 10; i++) {
      const attempt = f.work.admit(claim, operation(), randomUUID()).attempt;
      f.work.markSent(claim, attempt.id);
      f.work.observe({ ...outcome(attempt.id), result: { text, ordinal: i } }); attempts.push(attempt);
    }
    const first = f.work.history(task.id);
    assert.ok('operations' in first); assert.equal(first.operations.length, 8); assert.ok(first.nextCursor);
    const second = f.work.history(task.id, { after: first.nextCursor });
    assert.ok('operations' in second); assert.equal(second.operations.length, 2); assert.equal(second.nextCursor, null);
    let offset = 0, hash: string | undefined, complete = '';
    while (true) {
      const part = f.work.history(task.id, { operationId: attempts[0]!.operationId, offset, hash });
      assert.ok('content' in part); assert.ok(part.content.length <= 8000); assert.ok(!/[\uD800-\uDBFF]$/.test(part.content));
      complete += part.content; hash = part.hash;
      if (part.nextOffset === null) break; offset = part.nextOffset;
    }
    assert.equal(JSON.parse(complete).result.text, text);
    assert.throws(() => f.work.history(task.id, { operationId: attempts[0]!.operationId, offset: 8000, hash: '0'.repeat(64) }), /changed/);
    const other = f.work.apply(start('Unrelated task'))[0]!;
    assert.throws(() => f.work.history(other.id, { operationId: attempts[0]!.operationId }), /not part of this task/);
    const model = f.work.admit(claim, { ...operation(), adapter: 'model', request: { messages: ['private-prompt-marker'] } }, randomUUID()).attempt;
    f.work.observe({ ...outcome(model.id), result: { status: 'complete', text: 'Visible answer.', continuation: { reasoning: 'private-reasoning-marker', native: { output: ['private-native-marker'] } } } });
    const visible = f.work.history(task.id, { operationId: model.operationId });
    assert.ok('content' in visible); assert.ok(visible.content.includes('Visible answer.')); assert.ok(!visible.content.includes('private-'));
  } finally { await f.close(); }
});

test('delegation respects current parent intent and cannot steer unrelated or owner-paused tasks', async () => {
  const f = await fixture();
  try {
    const parent = f.work.apply(start('Parent'))[0]!, claim = f.work.claim()!;
    const unrelated = f.work.apply(start('Independent'))[0]!;
    const child = f.work.apply(start('Child', { parent: { id: parent.id, revision: claim.revision } }))[0]!;
    const admission = (adapter: string, request: unknown) => f.work.admit(claim, { ...operation(), adapter, request }, randomUUID()).attempt;
    const wrong = admission('steer_child_task', { taskId: unrelated.id, revision: unrelated.revision, goal: 'Change unrelated work.' });
    assert.throws(() => f.work.coordinate(claim, wrong.id), /direct child/);
    f.work.observe({ id: randomUUID(), attemptId: wrong.id, outcome: 'failed', released: true, result: null });
    const paused = f.work.apply(command(child, 'pause'))[0]!;
    const steer = admission('steer_child_task', { taskId: paused.id, revision: paused.revision, goal: 'Bypass the owner pause.' });
    assert.throws(() => f.work.coordinate(claim, steer.id), /Resume/);
    f.work.observe({ id: randomUUID(), attemptId: steer.id, outcome: 'failed', released: true, result: null });
    const next = admission('delegate_task', { goal: 'After Stop.' });
    f.work.apply(command(f.work.task(parent.id)!, 'stop'));
    assert.throws(() => f.work.coordinate(claim, next.id));
    assert.equal(f.work.children(parent.id).length, 1); assert.equal(f.work.task(child.id)?.intent, 'stop');
    assert.equal(f.work.task(unrelated.id)?.intent, 'run');
  } finally { await f.close(); }
});

test('task commands, journal and delivery commit together and duplicate commands retain their receipt', async () => {
  const f = await fixture(), db = new Database(f.path);
  try {
    const request = start('Write a report');
    db.exec("CREATE TRIGGER fail_delivery BEFORE INSERT ON pending_delivery BEGIN SELECT RAISE(ABORT,'injected delivery failure'); END");
    assert.throws(() => f.work.apply(request), /injected/);
    for (const table of ['task', 'task_command', 'task_transition', 'pending_delivery']) assert.equal((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n, 0);
    db.exec('DROP TRIGGER fail_delivery');
    const receipt = f.work.apply(request);
    assert.deepEqual(f.work.apply(request), receipt);
    assert.throws(() => f.work.apply({ ...request, goal: 'Changed' }), /different content/);
    assert.equal(f.work.events(0).length, 1);
    f.work.acknowledge(f.work.snapshot().sequence);
    assert.equal((db.prepare('SELECT sum(acknowledged) AS n FROM pending_delivery').get() as { n: number }).n, 1);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  } finally { db.close(); await f.close(); }
});

test('stop owns descendants but not independent prerequisites, and late success cannot resume it', async () => {
  const f = await fixture();
  try {
    const parent = f.work.apply(start('Parent'))[0]!;
    const independent = f.work.apply(start('Independent'))[0]!;
    const child = f.work.apply(start('Child', { parent: { id: parent.id, revision: parent.revision }, dependencies: [independent.id] }))[0]!;
    const claim = f.work.claim()!;
    const attempt = f.work.admit(claim, operation([{ key: 'file:c:/work/report', mode: 'write' }]), randomUUID()).attempt;
    const stop = command(f.work.task(claim.taskId)!, 'stop');
    f.work.apply(stop);
    assert.equal(f.work.task(parent.id)?.intent, 'stop');
    assert.equal(f.work.task(child.id)?.intent, 'stop');
    assert.equal(f.work.task(independent.id)?.intent, 'run');
    assert.throws(() => f.work.markSent(claim, attempt.id), /superseded/);
    const observed = outcome(attempt.id);
    f.work.observe(observed); f.work.observe(observed);
    assert.equal(f.work.task(claim.taskId)?.status, 'stopped');
    assert.equal(f.work.attempt(attempt.id)?.outcome, 'succeeded');
    assert.throws(() => f.work.advance(claim, 'ready', { continue: true }, null), /superseded/);
    assert.throws(() => f.work.observe({ ...observed, result: 'changed' }), /cannot change/);
  } finally { await f.close(); }
});

test('exclusive overlapping paths wait for cleanup while independent readers can run together', async () => {
  const f = await fixture();
  try {
    f.work.apply(start('Writer')); const first = f.work.claim()!;
    f.work.apply(start('Other writer')); const second = f.work.claim()!;
    const attempt = f.work.admit(first, operation([{ key: 'file:c:/checkout', mode: 'write' }]), randomUUID()).attempt;
    const edit = operation([{ key: 'file:c:/checkout/readme.md', mode: 'write' }]);
    f.work.observe(outcome(attempt.id, false));
    assert.throws(() => f.work.admit(second, edit, randomUUID()), /conflicting resource/);
    assert.throws(() => f.work.advance(first, 'completed', null, null), /Resolve all/);
    f.work.observe(outcome(attempt.id, true));
    f.work.admit(second, edit, randomUUID());
    for (const name of ['Reader A', 'Reader B']) {
      f.work.apply(start(name));
      const reader = f.work.claim()!;
      f.work.admit(reader, operation([{ key: 'file:c:/reference', mode: 'read' }]), randomUUID());
    }
    assert.equal(f.work.snapshot().tasks.filter(task => task.status === 'running').length, 4);
  } finally { await f.close(); }
});

test('steering invalidates in-flight work and the continuation waits for every operation', async () => {
  const f = await fixture();
  try {
    f.work.apply(start('Original request')); const old = f.work.claim()!;
    const oldAttempt = f.work.admit(old, operation(), randomUUID()).attempt;
    f.work.apply({ kind: 'steer', commandId: randomUUID(), taskId: old.taskId, revision: old.revision, goal: 'Corrected request' });
    assert.equal(f.work.claim(), undefined);
    assert.throws(() => f.work.admit(old, operation(), randomUUID()), /superseded/);
    f.work.observe(outcome(oldAttempt.id));
    const claim = f.work.claim()!;
    assert.notEqual(claim.generation, old.generation);
    const a = f.work.admit(claim, operation(), randomUUID()).attempt;
    const b = f.work.admit(claim, operation(), randomUUID()).attempt;
    f.work.observe(outcome(a.id));
    assert.throws(() => f.work.advance(claim, 'completed', null, null), /Resolve all/);
    f.work.observe(outcome(b.id));
    const final = f.work.advance(claim, 'completed', { result: 'Verified artifact' }, null);
    assert.equal(final.goal, 'Corrected request');
    assert.equal(final.status, 'completed');
  } finally { await f.close(); }
});

for (const stage of ['model', 'tools']) test(`steering retains completed observations and supersedes pending ${stage} work`, async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Improve the app.'))[0]!, claim = f.work.claim()!;
    const messages = [{ role: 'assistant', content: 'Earlier checked result.' }, { role: 'user', content: 'Keep source ownership.' }];
    const pending = { role: 'assistant', content: null, tool_calls: [{ id: 'pending-call', type: 'function', function: { name: 'write_file', arguments: '{}' } }] };
    const state = { version: 1, step: randomUUID(), stage, messages: stage === 'tools' ? [...messages, pending] : messages,
      offerId: 'old-offer', proposals: [{ id: 'pending-call', name: 'write_file', arguments: {} }], blocked: true, ownerQuestion: 'Old question', coordinationCursor: 12 };
    const ready = f.work.advance(claim, 'ready', state, null);
    const steered = f.work.apply({ kind: 'steer', commandId: randomUUID(), taskId: task.id, revision: ready.revision, goal: 'Also improve speed.' })[0]!;
    const continued = steered.continuation as typeof state;
    assert.ok(continued, 'Routine steering must not erase all working observations.');
    assert.deepEqual(continued.messages.slice(0, 2), messages);
    assert.equal(continued.messages.length, 3); assert.equal(continued.stage, 'model'); assert.notEqual(continued.step, state.step);
    assert.equal(continued.offerId, undefined); assert.equal(continued.proposals, undefined); assert.equal(continued.ownerQuestion, undefined);
    assert.equal(continued.coordinationCursor, 12); assert.equal(steered.intent, 'run');
  } finally { await f.close(); }
});

test('dependency cycles roll back, holds block dispatch, and stale commands cannot overwrite revisions', async () => {
  const f = await fixture();
  try {
    const a = f.work.apply(start('A'))[0]!;
    const b = f.work.apply(start('B', { dependencies: [a.id] }))[0]!;
    assert.throws(() => f.work.apply({ kind: 'steer', commandId: randomUUID(), taskId: a.id, revision: a.revision, goal: 'cycle', dependencies: [b.id] }), /cycle/);
    assert.deepEqual(f.work.task(a.id), a);
    const claim = f.work.claim()!;
    const input = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'Actually, reconsider A.' };
    f.store.accept(input);
    f.work.hold(input.commandId, a.id, claim.revision);
    assert.throws(() => f.work.admit(claim, operation(), randomUUID()), /superseded/);
    assert.equal(f.work.claim(), undefined);
    f.work.releaseHold(input.commandId, a.id);
    assert.ok(f.work.claim());
    assert.throws(() => f.work.apply(command(a, 'pause')), /changed/);
  } finally { await f.close(); }
});

test('restart retains uncertain effects and resource claims even after a worker has disappeared', async () => {
  const f = await fixture();
  let reopened: ConversationStore | undefined;
  try {
    f.work.apply(start('Work')); const claim = f.work.claim() as TaskClaim;
    const op = operation([{ key: 'file:c:/data', mode: 'write' }]);
    const attempt = f.work.admit(claim, op, randomUUID()).attempt;
    assert.equal(f.work.admit(claim, op, attempt.id).created, false);
    assert.throws(() => f.work.admit(claim, { ...op, request: 'different' }, attempt.id), /different input/);
    f.work.markSent(claim, attempt.id);
    reopened = new ConversationStore(f.path); reopened.work.recover();
    assert.equal(reopened.work.attempt(attempt.id)?.outcome, 'uncertain');
    assert.equal(reopened.work.claim(), undefined);
    reopened.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'uncertain', result: 'Process stopped, effect unknown.', released: true });
    assert.equal(reopened.work.claim(), undefined, 'A released process does not resolve an unknown effect');
    reopened.work.observe(outcome(attempt.id));
    assert.ok(reopened.work.claim());
  } finally { reopened?.close(); await f.close(); }
});

test('a resource released before wait registration does not strand its contender', async () => {
  const f = await fixture();
  try {
    f.work.apply(start('Holder')); const holder = f.work.claim()!;
    f.work.apply(start('Contender')); const contender = f.work.claim()!;
    const resources: Resource[] = [{ key: 'local', mode: 'write' }];
    const attempt = f.work.admit(holder, operation(resources), randomUUID()).attempt;
    assert.throws(() => f.work.admit(contender, operation(resources), randomUUID()), /conflicting/);
    f.work.observe(outcome(attempt.id));
    assert.equal(f.work.waitForResources(contender, { resources: true }, resources), false);
    assert.equal(f.work.task(contender.taskId)?.status, 'running');
    assert.equal(f.work.admit(contender, operation(resources), randomUUID()).created, true);
  } finally { await f.close(); }
});

test('dependency checks include the parent completion obligation and child waits do not reschedule', async () => {
  const f = await fixture();
  try {
    const parent = f.work.apply(start('Parent'))[0]!;
    assert.throws(() => f.work.apply(start('Cyclic child', { parent: { id: parent.id, revision: parent.revision }, dependencies: [parent.id] })), /cycle/);
    assert.equal(f.work.snapshot().tasks.length, 1);
    const child = f.work.apply(start('Child', { parent: { id: parent.id, revision: parent.revision } }))[0]!;
    const claim = f.work.claim()!;
    assert.equal(f.work.waitForChildren(claim, { children: true }), true);
    assert.equal(f.work.task(parent.id)?.status, 'waiting');
    const childClaim = f.work.claim()!; assert.equal(childClaim.taskId, child.id);
    assert.equal(f.work.claim(), undefined);
    f.work.advance(childClaim, 'completed', null, null);
    const waiting = f.work.task(parent.id)!;
    f.work.wake(parent.id, waiting.revision);
    const resumed = f.work.claim()!;
    assert.equal(f.work.waitForChildren(resumed, null), false);
    assert.equal(f.work.advance(resumed, 'completed', null, null).status, 'completed');
  } finally { await f.close(); }
});


test('dispatch and observation write failures preserve ownership and recover without replaying an unknown effect', async () => {
  const f = await fixture(), db = new Database(f.path);
  let reopened: ConversationStore | undefined;
  try {
    const task = f.work.apply(start('Perform one external fixture action'))[0]!, claim = f.work.claim()!;
    const attempt = f.work.admit(claim, operation([{ key: 'fixture/shared', mode: 'write' }]), randomUUID()).attempt;
    let externalEffects = 0;
    db.exec("CREATE TRIGGER fail_dispatch BEFORE UPDATE OF sent_at ON operation_attempt BEGIN SELECT RAISE(ABORT,'Injected dispatch write failure'); END");
    assert.throws(() => { f.work.markSent(claim, attempt.id); externalEffects++; }, /dispatch write failure/);
    assert.equal(externalEffects, 0); assert.equal(f.work.attempt(attempt.id)?.sentAt, null);
    db.exec('DROP TRIGGER fail_dispatch');
    f.work.markSent(claim, attempt.id); externalEffects++;
    db.exec("CREATE TRIGGER fail_release BEFORE DELETE ON resource_claim BEGIN SELECT RAISE(ABORT,'Injected observation write failure'); END");
    const observation = outcome(attempt.id);
    assert.throws(() => f.work.observe(observation), /observation write failure/);
    assert.equal(f.work.attempt(attempt.id)?.outcome, 'pending');
    assert.equal(f.work.attempt(attempt.id)?.released, false);
    assert.equal(db.prepare('SELECT 1 FROM operation_observation WHERE observation_id=?').get(observation.id), undefined);
    assert.ok(db.prepare('SELECT 1 FROM resource_claim WHERE attempt_id=?').get(attempt.id));
    db.exec('DROP TRIGGER fail_release');
    f.work.apply(command(f.work.task(task.id)!, 'stop'));
    f.store.close(); reopened = new ConversationStore(f.path); reopened.work.recover();
    assert.equal(reopened.work.attempt(attempt.id)?.outcome, 'uncertain');
    assert.equal(reopened.work.claim(), undefined);
    reopened.work.observe(observation); reopened.work.observe(observation);
    assert.equal(externalEffects, 1); assert.equal(reopened.work.task(task.id)?.status, 'stopped');
    assert.equal(reopened.work.attempt(attempt.id)?.outcome, 'succeeded');
    assert.equal(reopened.work.claim(), undefined);
    assert.equal(db.prepare('SELECT 1 FROM resource_claim WHERE attempt_id=?').get(attempt.id), undefined);
  } finally { reopened?.close(); db.close(); await f.close(); }
});

test('question answers preserve task context, validate choices, and deduplicate delivery', async () => {
  const f = await fixture();
  try {
    const started = start('Choose a report format'); f.work.apply(started);
    const claim = f.work.claim()!;
    const state = { version: 1, step: randomUUID(), stage: 'model', messages: [{ role: 'user', content: 'Earlier task context' }],
      ownerQuestion: 'Which formats?', ownerQuestionId: randomUUID(), ownerQuestionMode: 'multiple', ownerQuestionOptions: [{ label: 'PDF' }, { label: 'HTML' }] };
    const task = f.work.advance(claim, 'waiting', state, state.ownerQuestion);
    const answer: TaskCommand = { kind: 'answer', commandId: randomUUID(), taskId: task.id, revision: task.revision, questionId: state.ownerQuestionId, answer: { selections: ['PDF', 'HTML'], text: 'Use a dark theme.' } };
    assert.throws(() => f.work.apply({ ...answer, answer: { selections: ['Unknown'], text: '' } }), /answer/);
    assert.throws(() => f.work.apply({ ...answer, questionId: randomUUID() }), /question/);
    const resumed = f.work.apply(answer)[0]!;
    assert.equal(resumed.status, 'ready'); assert.equal(resumed.goal, started.goal);
    const continued = resumed.continuation as { ownerQuestion?: string; messages: { content: string }[] };
    assert.equal(continued.ownerQuestion, undefined);
    assert.equal(continued.messages[0]!.content, 'Earlier task context');
    assert.deepEqual(JSON.parse(continued.messages[1]!.content).answer, answer.answer);
    assert.deepEqual(f.work.apply(answer), [resumed]);
    assert.throws(() => f.work.apply({ ...answer, commandId: randomUUID() }), /changed/);
  } finally { await f.close(); }
});

test('resuming a paused question keeps it waiting for an explicit answer', async () => {
  const f = await fixture();
  try {
    f.work.apply(start('Choose the tint'));
    const claim = f.work.claim()!;
    const task = f.work.advance(claim, 'waiting', { version: 1, step: randomUUID(), stage: 'model', messages: [], ownerQuestion: 'Which tint?', ownerQuestionId: randomUUID() }, 'Which tint?');
    const paused = f.work.apply(command(task, 'pause'))[0]!;
    const resumed = f.work.apply(command(paused, 'resume'))[0]!;
    assert.equal(resumed.status, 'waiting'); assert.equal(resumed.waitReason, 'Which tint?');
    assert.equal(f.work.claim(), undefined);
  } finally { await f.close(); }
});


test('explicit interim messages survive later progress and restart without completing or pausing work', async () => {
  const f = await fixture();
  try {
    const task = f.work.apply(start('Continue after reporting a useful finding'))[0]!, claim = f.work.claim()!;
    const report = f.work.admit(claim, { ...operation(), adapter: 'report_task_progress', request: { text: 'The defect is confirmed; implementation continues.' } }, randomUUID()).attempt;
    f.work.observe(outcome(report.id));
    for (let index = 0; index < 85; index++) {
      const later = f.work.admit(claim, { ...operation(), adapter: 'write_file' }, randomUUID()).attempt;
      f.work.observe(outcome(later.id));
    }
    assert.equal(f.work.task(task.id)?.intent, 'run'); assert.equal(f.work.task(task.id)?.status, 'running');
    assert.ok(f.work.progress(task.id).some(item => item.message && item.text === 'The defect is confirmed; implementation continues.'));
    const reopened = new ConversationStore(f.path);
    try { assert.ok(reopened.work.progress(task.id).some(item => item.message && item.text === 'The defect is confirmed; implementation continues.')); }
    finally { reopened.close(); }
  } finally { await f.close(); }
});


test('ready owner tasks take fair turns rather than letting an older task monopolize dispatch', async () => {
  const f = await fixture();
  try {
    const old = f.work.apply(start('Long-running original work'))[0]!, fresh = f.work.apply(start('New owner request'))[0]!;
    const background = f.work.apply(start('Background review'), 'memory-review')[0]!;
    const observer = new Database(f.path);
    try {
      observer.prepare('UPDATE task SET created_at=?,updated_at=? WHERE task_id=?').run('2020-01-01T00:00:00Z', '2024-01-01T00:00:00Z', old.id);
      observer.prepare('UPDATE task SET created_at=?,updated_at=? WHERE task_id=?').run('2021-01-01T00:00:00Z', '2023-01-01T00:00:00Z', fresh.id);
      observer.prepare('UPDATE task SET created_at=?,updated_at=? WHERE task_id=?').run('2010-01-01T00:00:00Z', '2010-01-01T00:00:00Z', background.id);
    } finally { observer.close(); }
    const next = f.work.claim()!; assert.equal(next.taskId, fresh.id, 'A ready task that has waited longer must run before recently advanced older work.');
    f.work.advance(next, 'ready', null, null);
    const following = f.work.claim()!; assert.equal(following.taskId, old.id);
    f.work.apply(command(f.work.task(fresh.id)!, 'pause'));
    f.work.advance(following, 'completed', {}, null);
    assert.equal(f.work.claim()!.taskId, background.id, 'Background review yields while owner work can run.');
  } finally { await f.close(); }
});


test('startup recovers only an unclassified connection wait, preserving auth, questions and pause', async () => {
  for (const mode of ['connection', 'authentication', 'question', 'pause']) {
    const f = await fixture();
    try {
      const task = f.work.apply(start('Recover the model connection'))[0]!, claim = f.work.claim()!;
      const step = 'connection', error = 'The model connection failed. Partial output and known usage are retained.';
      const attempt = f.work.admit(claim, { ...operation(), adapter: 'model', effectKey: 'model:' + step }, randomUUID()).attempt;
      f.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true,
        result: { status: 'failed', error, startedAt: new Date().toISOString(), ...(mode === 'authentication' ? { failure: { code: 'authentication', retryable: false } } : {}) } });
      f.work.advance(claim, 'waiting', { stage: 'model', step, blocked: true, ...(mode === 'question' ? { ownerQuestion: 'Which target?' } : {}) }, error);
      if (mode === 'pause') f.work.apply(command(f.work.task(task.id)!, 'pause'));
      assert.equal(f.work.recoverRateLimits(), mode === 'connection' ? 1 : 0);
      assert.equal(f.work.task(task.id)?.status, mode === 'connection' ? 'ready' : 'waiting');
    } finally { await f.close(); }
  }
});

test('startup recovers only interrupted inference waits, preserving questions, pause and stop', async () => {
  for (const mode of ['restart', 'other', 'question', 'pause', 'stop']) {
    const f = await fixture();
    try {
      const task = f.work.apply(start('Continue after restarting the server'))[0]!, claim = f.work.claim()!;
      const error = 'The server restarted during this attempt. Output and known usage are retained.';
      const attempt = f.work.admit(claim, { ...operation(), adapter: 'model', effectKey: 'model:restart' }, randomUUID()).attempt;
      f.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true,
        result: { status: 'interrupted', error: mode === 'other' ? 'Interrupted by owner.' : error, startedAt: new Date().toISOString() } });
      f.work.advance(claim, 'waiting', { stage: 'model', step: 'restart', blocked: true,
        ...(mode === 'question' ? { ownerQuestion: 'Which target?' } : {}) }, error);
      if (mode === 'pause' || mode === 'stop') f.work.apply(command(f.work.task(task.id)!, mode));
      assert.equal(f.work.recoverRateLimits(), mode === 'restart' ? 1 : 0);
      assert.equal(f.work.task(task.id)?.status, mode === 'restart' ? 'ready' : mode === 'stop' ? 'stopped' : 'waiting');
    } finally { await f.close(); }
  }
});
