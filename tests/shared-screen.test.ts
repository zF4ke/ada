import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { SharedScreen } from '../apps/server/src/work/shared-screen.ts';
import type { FrameRequest, SharedFrame } from '../packages/protocol/src/screen-sharing.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ScreenTools } from '../apps/server/src/work/screen.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { finishKnowledgeErasure } from '../apps/server/src/knowledge/erasure.ts';

const signal = () => new AbortController().signal;
const selection = () => ({ id: randomUUID(), name: 'Disposable fixture', kind: 'window' as const, startedAt: new Date().toISOString() });
const frame = (request: FrameRequest): SharedFrame => ({ requestId: request.id, shareId: request.shareId, presentedAt: new Date().toISOString(), encodedAt: new Date().toISOString(), width: 10, height: 10, jpeg: Buffer.from([255, 216, 255, 217]).toString('base64') });

test('shared screens retain no idle frames and request each observation separately', async () => {
  const screens = new SharedScreen(1000), share = screens.start(selection());
  const waiting = screens.next(share.id, signal());
  const observation = screens.observe(signal());
  const request = await waiting; assert.ok(request);
  screens.deliver(frame(request));
  assert.equal((await observation).share.id, share.id);
  assert.throws(() => screens.deliver(frame(request)), /no longer pending/);
  const second = screens.observe(signal()), next = await screens.next(share.id, signal()); assert.ok(next);
  assert.notEqual(request.id, next.id);
  screens.deliver(frame(next)); await second;
  screens.close();
});

test('Stop, source replacement, lease loss, cancellation and unavailable frames never return cached images', async () => {
  let time = Date.now();
  const screens = new SharedScreen(1000, () => time);
  let share = screens.start(selection());
  const stopped = assert.rejects(screens.observe(signal()), /stopped/);
  const request = await screens.next(share.id, signal()); assert.ok(request);
  screens.stop(share.id); await stopped;
  share = screens.start(selection());
  assert.throws(() => screens.deliver(frame(request)), /no longer pending/);
  screens.stop(request.shareId); assert.equal(screens.state()?.id, share.id);
  const replaced = assert.rejects(screens.observe(signal()), /stopped/);
  share = screens.start(selection()); await replaced;
  const controller = new AbortController();
  const cancelled = assert.rejects(screens.observe(controller.signal), /abort/i);
  controller.abort(); await cancelled;
  const unavailable = assert.rejects(screens.observe(signal()), /unavailable/);
  const next = await screens.next(share.id, signal()); assert.ok(next);
  screens.fail(share.id, next.id); await unavailable;
  time += 31000;
  assert.equal(screens.state(), null);
  await assert.rejects(screens.observe(signal()), /No screen/);
});

test('shared observations reject stale, malformed and cross-session frames and time out', async () => {
  const screens = new SharedScreen(30), share = screens.start(selection());
  const timeout = assert.rejects(screens.observe(signal()), /unavailable/);
  const request = await screens.next(share.id, signal()); assert.ok(request);
  assert.throws(() => screens.deliver({ ...frame(request), shareId: randomUUID() }), /no longer pending/);
  assert.throws(() => screens.deliver({ ...frame(request), presentedAt: '2000-01-01T00:00:00Z' }), /stale/);
  assert.throws(() => screens.deliver({ ...frame(request), width: 0 }), /Invalid/);
  assert.throws(() => screens.deliver({ ...frame(request), jpeg: 'aGVsbG8=' }), /Invalid/);
  await timeout; screens.close();
});

test('an admitted shared-screen tool retains source scope and exact image evidence without granting native input', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada shared evidence '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const screens = new SharedScreen(), tools = new ScreenTools(undefined, undefined, screens), share = screens.start(selection());
  try {
    const task = randomUUID(), attempt = randomUUID();
    const owner = randomUUID();
    await persistence.accept({ version: 1, conversationId: 'main', commandId: owner, content: 'Inspect my shared fixture window.' });
    await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId: task, sourceCommandId: owner, goal: 'Inspect shared fixture.', model: 'fixture' });
    const waiting = screens.next(share.id, signal());
    const result = tools.execute(persistence, directory, task, attempt, 'observe_shared_screen', {}, signal(), async () => true);
    const request = await waiting; assert.ok(request); const supplied = frame(request); screens.deliver(supplied);
    const response = await result; assert.equal(response.outcome, 'succeeded');
    const value = response.value as { image: { recordId: string; revisionId: string } };
    const retained = await persistence.knowledge('inspect', value.image.recordId, value.image.revisionId); assert.ok(retained);
    assert.equal(retained.content.kind, 'asset');
    if (retained.content.kind !== 'asset') throw new Error('Expected image asset');
    assert.deepEqual(await new KnowledgeAssets(directory, persistence).read(retained.content.hash, retained.content.bytes), Buffer.from(supplied.jpeg, 'base64'));
    assert.equal(retained.links[0]?.role, 'derived_from');
    await assert.rejects(tools.execute(persistence, directory, task, randomUUID(), 'screen_act', { observation: request.id, action: 'click', x: 0, y: 0 }, signal(), async () => true), /Observe the screen again/);
    const denied = await tools.execute(persistence, directory, task, randomUUID(), 'observe_shared_screen', {}, signal(), async () => false);
    assert.equal(denied.outcome, 'cancelled');
    const source = await persistence.knowledge('input', owner); assert.ok(source);
    const plan = await persistence.deletionPlan([source.source.recordId]), deletion = randomUUID();
    assert.ok(plan.assetHashes.includes(retained.content.hash));
    await persistence.eraseKnowledge(deletion, plan.roots, plan.fingerprint);
    assert.deepEqual(await finishKnowledgeErasure(persistence, directory), [{ id: deletion, complete: true }]);
    assert.equal(await persistence.knowledge('inspect', value.image.recordId), undefined);
    await assert.rejects(new KnowledgeAssets(directory, persistence).read(retained.content.hash, retained.content.bytes));
  } finally { screens.close(); await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true }); }
});
