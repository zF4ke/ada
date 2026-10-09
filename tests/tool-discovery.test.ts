import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { ConversationStore } from '../apps/server/src/store.ts';
import type { TaskClaim } from '../packages/protocol/src/work.ts';

test('committed discovery survives new history, steering and restart while staying task scoped', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada tool discovery ')), path = join(directory, 'ada.sqlite');
  let store = new ConversationStore(path);
  try {
    let work = store.work;
    const task = work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Inspect a site.', model: 'fixture' })[0]!;
    const claim = work.claim()!;
    const admit = (claim: TaskClaim, request: unknown) => work.admit(claim, { id: randomUUID(), effectKey: randomUUID(),
      adapter: 'discover_tools', request, resources: [] }, randomUUID()).attempt;
    const discovery = admit(claim, { names: ['browser_open'] });
    assert.deepEqual(work.discoveredTools(task.id), []);
    assert.deepEqual((work.discoverTools(claim, discovery.id).result as { loaded: string[] }).loaded, ['browser_open']);
    assert.deepEqual(work.discoverTools(claim, discovery.id), work.attempt(discovery.id));
    work.advance(claim, 'ready', { version: 1, stage: 'model', messages: [] }, null);
    work.apply({ kind: 'steer', commandId: randomUUID(), taskId: task.id, revision: work.task(task.id)!.revision, goal: 'Inspect another site.' });
    assert.deepEqual(work.discoveredTools(task.id), ['browser_open']);
    const current = work.claim()!, stale = admit(current, { families: ['imports'] });
    work.apply({ kind: 'pause', commandId: randomUUID(), taskId: task.id, revision: current.revision });
    assert.throws(() => work.discoverTools(current, stale.id), /claim/);
    assert.deepEqual(work.discoveredTools(task.id), ['browser_open']);
    store.close(); store = new ConversationStore(path); work = store.work; work.recover();
    assert.deepEqual(work.discoveredTools(task.id), ['browser_open']);
    const other = work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Independent task.', model: 'fixture' })[0]!;
    assert.deepEqual(work.discoveredTools(other.id), []);
  } finally {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada tool discovery '));
    await rm(directory, { recursive: true, force: true });
  }
});

test('invalid discovery cannot partially expose tools and automatic reviews cannot admit it', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada tool discovery '));
  const store = new ConversationStore(join(directory, 'ada.sqlite')), work = store.work;
  try {
    const start = (purpose: 'owner' | 'memory-review') => work.apply({ kind: 'start', commandId: randomUUID(), taskId: randomUUID(), goal: 'Fixture', model: 'fixture' }, purpose)[0]!;
    const owner = start('owner'), claim = work.claim()!;
    const operation = { id: randomUUID(), effectKey: randomUUID(), adapter: 'discover_tools', request: { names: ['browser_open', 'invented'] }, resources: [] };
    const attempt = work.admit(claim, operation, randomUUID()).attempt;
    assert.throws(() => work.discoverTools(claim, attempt.id), /unavailable/);
    assert.equal(work.attempt(attempt.id)?.sentAt, null);
    assert.deepEqual(work.discoveredTools(owner.id), []);
    work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true, result: {} });
    work.advance(claim, 'completed', null, null);
    const review = start('memory-review'), reviewClaim = work.claim()!;
    assert.equal(reviewClaim.taskId, review.id);
    assert.throws(() => work.admit(reviewClaim, { ...operation, id: randomUUID() }, randomUUID()), /Automatic memory review/);
  } finally {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada tool discovery '));
    await rm(directory, { recursive: true, force: true });
  }
});
