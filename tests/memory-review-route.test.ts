import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ConversationStore } from '../apps/server/src/store.ts';
import { localModelDefaults } from '../packages/protocol/src/local-model-settings.ts';
import { defaultConfiguration } from '../apps/server/src/models/configuration.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { TaskClaim } from '../packages/protocol/src/work.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada review route '));
  let store = new ConversationStore(join(directory, 'ada.sqlite'));
  store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Retain this batch evidence.' } });
  const task = store.reviews.schedule('local/model')!;
  return { task, get store() { return store; }, reopen() { store.close(); store = new ConversationStore(join(directory, 'ada.sqlite')); store.work.recover(); }, async close() {
    store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada review route '));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } };
}
function releasedCall(store: ConversationStore, claim: TaskClaim, code = 'provider_error') {
  const attempt = store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID()).attempt;
  store.work.markSent(claim, attempt.id);
  store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true,
    result: { id: attempt.id, model: 'local/model', status: 'failed', failure: { code, retryable: false } } });
  return attempt;
}

test('restart follows the selected review route without replacing seeds, progress or consumed allowance', async () => {
  const f = await fixture();
  try {
    const seeds = f.store.reviews.seeds(f.task.id), claim = f.store.work.claim()!;
    releasedCall(f.store, claim, 'local_loading_forbidden');
    const check = f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'inspect_knowledge', request: { text: 'Checked the original.' }, resources: [] }, randomUUID()).attempt;
    f.store.work.markSent(claim, check.id);
    f.store.work.observe({ id: randomUUID(), attemptId: check.id, outcome: 'succeeded', released: true, result: { retained: true } });
    f.store.work.advance(claim, 'waiting', { version: 1, stage: 'model', step: randomUUID(), blocked: true, offerId: 'obsolete', coordinationCursor: 7,
      messages: [{ role: 'assistant', content: 'An old provider transcript.' }] }, 'Load the local model manually.');
    f.reopen();
    const changed = f.store.work.followReviewModel('openrouter/free');
    assert.equal(changed.length, 1); assert.equal(changed[0]!.id, f.task.id); assert.equal(changed[0]!.status, 'ready');
    assert.deepEqual(f.store.reviews.seeds(f.task.id), seeds);
    assert.deepEqual(f.store.work.reviewBudget(f.task.id), { used: 1, limit: 16 });
    const state = changed[0]!.continuation as { stage: string; coordinationCursor: number; offerId?: string; messages: { content: string }[] };
    assert.equal(state.stage, 'model'); assert.equal(state.coordinationCursor, 7); assert.equal(state.offerId, undefined);
    const retained = JSON.parse(state.messages[0]!.content);
    assert.deepEqual(retained.retainedOperations, [{ operationId: check.operationId, adapter: 'inspect_knowledge', outcome: 'succeeded' }]);
    assert.deepEqual(f.store.work.attempt(check.id)?.result, { retained: true });
    assert.deepEqual(f.store.work.followReviewModel('openrouter/free'), [], 'Settings changes with the same model preserve the transcript.');
  } finally { await f.close(); }
});

test('review route transitions wait for both worker ownership and unreleased effects', async () => {
  const f = await fixture();
  try {
    const claim = f.store.work.claim()!, attempt = f.store.work.admit(claim,
      { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID()).attempt;
    f.store.work.markSent(claim, attempt.id);
    assert.deepEqual(f.store.work.followReviewModel('openrouter/free'), []);
    f.store.work.abandon(claim); assert.deepEqual(f.store.work.followReviewModel('openrouter/free'), []);
    f.store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'cancelled', released: true, result: {} });
    assert.equal(f.store.work.followReviewModel('openrouter/free')[0]?.model, 'openrouter/free');
    assert.equal(f.store.work.reviewBudget(f.task.id)?.used, 1);
  } finally { await f.close(); }
});

test('owner pause and disabled review settings retain their authority across restart and model selection', async () => {
  const f = await fixture();
  try {
    f.store.reviews.setEnabled(false); f.reopen();
    assert.deepEqual(f.store.work.followReviewModel('openrouter/free'), []);
    f.store.reviews.setEnabled(true);
    const task = f.store.work.task(f.task.id)!;
    f.store.work.apply({ kind: 'pause', commandId: randomUUID(), taskId: task.id, revision: task.revision });
    f.reopen(); assert.deepEqual(f.store.work.followReviewModel('openrouter/free'), []);
    assert.equal(f.store.work.task(task.id)?.model, 'local/model');
    f.store.work.apply({ kind: 'resume', commandId: randomUUID(), taskId: task.id, revision: f.store.work.task(task.id)!.revision });
    assert.equal(f.store.work.followReviewModel('openrouter/free')[0]?.model, 'openrouter/free');
    f.store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: task.id, revision: f.store.work.task(task.id)!.revision });
    assert.deepEqual(f.store.work.followReviewModel('another-cloud'), []);
    assert.equal(f.store.work.task(task.id)?.intent, 'stop');
  } finally { await f.close(); }
});

test('questions, semantic blocks and exhausted terminal batches do not resume on model selection', async () => {
  for (const state of [{ code: 'provider_error', ownerQuestion: 'Which source?' }, { code: 'invalid_tool' }, { code: 'provider_error', terminal: true }]) {
    const f = await fixture();
    try {
      const claim = f.store.work.claim()!;
      for (let call = 0; call < (state.terminal ? 16 : 1); call++) releasedCall(f.store, claim, state.code);
      f.store.work.advance(claim, state.terminal ? 'failed' : 'waiting', { version: 1, stage: 'model', blocked: true,
        ...(state.ownerQuestion ? { ownerQuestion: state.ownerQuestion } : {}) }, 'Needs an explicit decision.');
      assert.deepEqual(f.store.work.followReviewModel('openrouter/free'), []);
      assert.equal(f.store.work.reviewBudget(f.task.id)?.used, state.terminal ? 16 : 1);
    } finally { await f.close(); }
  }
});

test('changing connectors recovers credential, billing and rate-limit blocks without granting more calls', async () => {
  for (const code of ['credentials_unavailable', 'billing_review', 'rate_limited']) {
    const f = await fixture();
    try {
      const claim = f.store.work.claim()!; releasedCall(f.store, claim, code);
      f.store.work.advance(claim, 'waiting', { version: 1, stage: 'model', blocked: true, messages: [] }, 'The current route is blocked.');
      assert.deepEqual(f.store.work.followReviewModel('local/model'), [], 'The same blocked route must not retry automatically.');
      const task = f.store.work.followReviewModel('openrouter/free')[0]!;
      assert.equal(task.status, 'ready'); assert.equal(task.model, 'openrouter/free');
      assert.deepEqual(f.store.work.reviewBudget(task.id), { used: 1, limit: 16 });
    } finally { await f.close(); }
  }
});

test('persisted selection atomically blocks stale review admission and dispatch but allows settlement', async () => {
  const f = await fixture();
  try {
    const claim = f.store.work.claim()!, attempt = f.store.work.admit(claim,
      { id: randomUUID(), effectKey: randomUUID(), adapter: 'inspect_knowledge', request: {}, resources: [] }, randomUUID()).attempt;
    f.store.saveModelConfiguration(defaultConfiguration());
    assert.throws(() => f.store.work.markSent(claim, attempt.id), /selected model changed/);
    assert.throws(() => f.store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID()), /selected model changed/);
    f.store.work.observe({ id: randomUUID(), attemptId: attempt.id, outcome: 'cancelled', released: true, result: {} });
    f.store.work.abandon(claim);
    assert.equal(f.store.work.followReviewModel('openrouter/free')[0]?.model, 'openrouter/free');
    assert.equal(f.store.work.reviewBudget(f.task.id)?.used, 0, 'A stale proposal consumes no model call allowance.');
  } finally { await f.close(); }
});

test('same local alias follows a changed physical model or endpoint, while output and context settings retain progress', async () => {
  for (const changed of [{ model: 'fixture-next' }, { baseUrl: 'http://127.0.0.1:1235/v1' }]) {
    const f = await fixture();
    try {
      const local = localModelDefaults({ model: 'fixture-old' }), configuration = { ...defaultConfiguration(), selected: 'local/model', local,
        routes: [...defaultConfiguration().routes, { model: 'local/model', providers: ['local'], charging: 'local' as const }] };
      f.store.saveModelConfiguration(configuration);
      const claim = f.store.work.claim()!;
      releasedCall(f.store, claim, 'local_loading_forbidden');
      const retained = { version: 1, stage: 'model', step: randomUUID(), blocked: true, messages: [{ role: 'assistant', content: 'Native reasoning.', local: { model: local.model, baseUrl: local.baseUrl } }] };
      f.store.work.advance(claim, 'waiting', retained, 'Load the selected local model manually.');
      f.reopen();
      f.store.saveModelConfiguration({ ...configuration, local: { ...local, contextLength: 65536, maxOutputTokens: 8192 } });
      assert.deepEqual(f.store.work.followReviewModel('local/model'), []);
      assert.deepEqual(f.store.work.task(f.task.id)?.continuation, retained);
      f.store.saveModelConfiguration({ ...configuration, local: { ...local, ...changed } });
      const resumed = f.store.work.followReviewModel('local/model')[0]!;
      assert.equal(resumed.model, 'local/model'); assert.equal(resumed.status, 'ready');
      assert.deepEqual(f.store.work.reviewBudget(f.task.id), { used: 1, limit: 16 });
      assert.ok(!JSON.stringify(resumed.continuation).includes('Native reasoning.'));
      const stale = f.store.work.claim()!;
      const attempt = f.store.work.admit(stale, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID()).attempt;
      f.store.saveModelConfiguration({ ...configuration, local: { ...local, model: 'fixture-third' } });
      assert.throws(() => f.store.work.markSent(stale, attempt.id), /selected model changed/);
      assert.throws(() => f.store.work.admit(stale, { id: randomUUID(), effectKey: randomUUID(), adapter: 'inspect_knowledge', request: {}, resources: [] }, randomUUID()), /selected model changed/);
    } finally { await f.close(); }
  }
});

for (const physicalLocalChange of [false, true]) test(`active review settles before following the latest ${physicalLocalChange ? 'physical local model' : 'selected route'}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada review route ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  let selected = 'local/model', aborted = false, settling = false;
  let local = localModelDefaults({ model: 'fixture-old' });
  let release!: () => void;
  const settled = new Promise<void>(resolve => { release = resolve; });
  const calls: string[] = [], physicalModels: string[] = [], faults: unknown[] = [];
  const configuration = () => ({ ...defaultConfiguration(), selected, local, routes: [...defaultConfiguration().routes,
    { model: 'local/model', providers: ['local'], charging: 'local' as const },
    { model: 'codex/gpt-6.1-sol', providers: ['codex'], charging: 'subscription' as const, effort: 'medium' as const }] });
  const models = {
    state: () => ({ configuration: configuration(), catalog: [], embeddingMetadata: null, liveVerified: [], configured: true }),
    async invoke(raw: unknown, signal?: AbortSignal): Promise<ModelAttempt> {
      const request = raw as { id: string; model: string };
      calls.push(request.model); physicalModels.push(local.model);
      const common = { id: request.id, model: request.model, startedAt: new Date().toISOString(), text: '',
        usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' as const } };
      if (calls.length === 1) { signal?.addEventListener('abort', () => { aborted = true; }, { once: true }); return { ...common, status: 'running' }; }
      return { ...common, status: 'failed', failure: { code: 'provider_error', retryable: false }, error: 'Synthetic provider block.' };
    },
    async attempt(): Promise<ModelAttempt | undefined> { return undefined; }, cancel() {},
    async settle() { settling = true; await settled; },
  };
  const work = new WorkCoordinator(persistence, models, new LocalTools(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe'))));
  work.on('fault', error => faults.push(error));
  const wait = async (condition: () => Promise<boolean> | boolean) => {
    const deadline = Date.now() + 5000;
    while (!await condition()) { if (Date.now() > deadline) throw new Error('Review route did not settle.'); await new Promise(resolve => setTimeout(resolve, 10)); }
  };
  try {
    await persistence.saveModelConfiguration(configuration());
    await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Active batch evidence.' } });
    const review = (await persistence.reviews('schedule', selected))!;
    const seeds = await persistence.reviews('seeds', review.id);
    await work.initialize(); await wait(() => calls.length === 1);
    if (physicalLocalChange) local = { ...local, model: 'fixture-intermediate' };
    else selected = 'codex/gpt-6.1-sol';
    await persistence.saveModelConfiguration(configuration());
    const transition = work.followSelectedReviewModel();
    await wait(() => settling && aborted);
    assert.equal(aborted, true); assert.equal((await persistence.work('task', review.id))?.model, 'local/model');
    assert.equal(calls.length, 1, 'The new provider must wait for old provider persistence to finish.');
    if (physicalLocalChange) local = { ...local, model: 'fixture-final' };
    else selected = 'openrouter/free';
    await persistence.saveModelConfiguration(configuration());
    const coalesced = work.followSelectedReviewModel();
    release(); await Promise.all([transition, coalesced]);
    await wait(async () => (await persistence.work('task', review.id))?.status === 'waiting');
    assert.deepEqual(calls, ['local/model', physicalLocalChange ? 'local/model' : 'openrouter/free']);
    if (physicalLocalChange) assert.deepEqual(physicalModels, ['fixture-old', 'fixture-final']);
    assert.deepEqual(await persistence.reviews('seeds', review.id), seeds);
    assert.deepEqual(await persistence.work('reviewBudget', review.id), { used: 2, limit: 16 });
    assert.deepEqual(faults, []);
  } finally {
    release(); await work.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada review route '));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
