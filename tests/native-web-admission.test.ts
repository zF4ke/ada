import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../apps/server/src/store.ts';
import { ModelService, validateConfiguration } from '../apps/server/src/models/service.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { validateCompletionEvidence } from '../apps/server/src/work/completion-evidence.ts';
import type { ModelAttempt, NativePublicWebGrant } from '../packages/protocol/src/models.ts';
import type { KnowledgeDecision, KnowledgeOffer } from '../packages/protocol/src/activation.ts';

const select = (offer: KnowledgeOffer): KnowledgeDecision => ({ offerId: offer.id, selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Synthetic selected context.' })), exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'irrelevant', reason: 'Fixture context selection.' })), gaps: [] });
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada web admission ')), store = new ConversationStore(join(directory, 'ada.sqlite'));
  const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Synthetic selected private source.' } });
  const task = store.work.apply({ kind: 'start', taskId: randomUUID(), commandId: randomUUID(), goal: 'Research a public question.', model: 'codex/gpt-6-astra' })[0]!;
  const claim = store.work.claim()!, activation = store.context.accept(task.id, select(store.context.offer(task.id, claim.revision, { text: 'public question', directIds: [source.recordId] })));
  const operationId = randomUUID();
  const grant: NativePublicWebGrant = { version: 1, policy: 'codex-native-public-web-v1', taskId: task.id, taskRevision: claim.revision, generation: claim.generation, activationId: activation.id, operationId };
  const attempt = store.work.admit(claim, { id: operationId, adapter: 'model', effectKey: 'model:fixture', resources: [], activationId: activation.id, request: { model: task.model, nativePublicWeb: grant } }, randomUUID()).attempt;
  store.work.markSent(claim, attempt.id);
  const result: ModelAttempt = { id: attempt.id, model: task.model, startedAt: attempt.admittedAt, status: 'complete', text: 'Derived answer ação 日本語 with an exact caveat.', usage: { inputTokens: 20, outputTokens: 8, cost: null, accounting: 'unknown', billing: 'subscription' }, nativePublicWeb: {
    grant, binding: { model: 'gpt-6-astra', effort: 'low', tier: 'default', account: 'a'.repeat(64), catalog: 'b'.repeat(64), executableVersion: '0.165.0', providerBase: 'https://chatgpt.com/backend-api/codex' }, derived: true, originalBodies: false, turnCompleted: true,
    observations: [{ id: 'web', threadId: 'thread', turnId: 'turn', state: 'completed', query: 'Synthetic private query must not reappear.', action: { type: 'search', query: 'public question' }, results: [{ url: 'https://example.org/source', title: 'Synthetic private result.' }] }],
  } };
  return { directory, store, source, task, claim, activation, attempt, result, async close() { store.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10 }); } };
}

for (const invalidate of ['stop', 'context-change', 'erasure'] as const) test(`native web canonical publication removes late bodies after ${invalidate}`, async () => {
  const f = await fixture();
  try {
    if (invalidate === 'stop') f.store.work.apply({ kind: 'stop', commandId: randomUUID(), taskId: f.task.id, revision: f.store.work.task(f.task.id)!.revision });
    if (invalidate === 'context-change') f.store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Change the research instruction before publishing.' } });
    if (invalidate === 'erasure') { f.store.work.observe({ id: randomUUID(), attemptId: f.attempt.id, outcome: 'succeeded', released: true, result: f.result }); f.store.work.abandon(f.claim); const plan = f.store.deletionPlan([f.source.recordId]); f.store.eraseKnowledge(randomUUID(), [f.source.recordId], plan.fingerprint); }
    const observed = f.store.work.observe({ id: randomUUID(), attemptId: f.attempt.id, outcome: 'succeeded', released: true, result: f.result });
    if (invalidate !== 'erasure') assert.notEqual(observed.outcome, 'succeeded');
    assert.doesNotMatch(JSON.stringify(observed.result), /Synthetic private query|Synthetic private result|Derived answer/);
    assert.equal(observed.released, true);
  } finally { await f.close(); }
});

test('native web bodies never enter the separate model accounting record, including a late write after erasure', async () => {
  const f = await fixture();
  try {
    f.store.beginModelAttempt({ ...f.result, nativePublicWeb: undefined, status: 'interrupted', text: '' }, 'fixture');
    f.store.work.observe({ id: randomUUID(), attemptId: f.attempt.id, outcome: 'cancelled', released: true, result: { ...f.result, nativePublicWeb: undefined, status: 'interrupted', text: '' } }); f.store.work.abandon(f.claim);
    const plan = f.store.deletionPlan([f.source.recordId]); f.store.eraseKnowledge(randomUUID(), [f.source.recordId], plan.fingerprint);
    f.store.saveModelAttempt(f.result);
    const saved = f.store.modelAttempt(f.result.id)!;
    assert.doesNotMatch(JSON.stringify(saved), /Synthetic private query|Synthetic private result|Derived answer/);
    assert.equal(saved.usage.inputTokens, 20); assert.equal(saved.nativePublicWeb?.observationCount, 1);
  } finally { await f.close(); }
});

test('completion accepts only its own admitted successful native web operation as model verification', async () => {
  const f = await fixture();
  try {
    const observed = f.store.work.observe({ id: randomUUID(), attemptId: f.attempt.id, outcome: 'succeeded', released: true, result: f.result });
    assert.equal((observed.result as ModelAttempt).text, f.result.text);
    assert.deepEqual((observed.result as ModelAttempt).nativePublicWeb, f.result.nativePublicWeb);
    assert.doesNotThrow(() => validateCompletionEvidence([observed], [observed.operationId], true));
    for (const invalid of [
      { ...observed, result: { ...f.result, nativePublicWeb: undefined } },
      { ...observed, request: { model: f.task.model } },
      { ...observed, taskId: randomUUID() },
      { ...observed, released: false },
      { ...observed, outcome: 'failed' as const },
      { ...observed, result: { ...f.result, nativePublicWeb: { ...f.result.nativePublicWeb!, turnCompleted: false } } },
    ]) assert.throws(() => validateCompletionEvidence([invalid], [invalid.operationId], true));
    assert.throws(() => validateCompletionEvidence([{ ...observed, adapter: 'delegate_task', result: { nativePublicWeb: f.result.nativePublicWeb } }], [observed.operationId], true));
  } finally { await f.close(); }
});

test('native web flag is Codex-only, optional, and preserved without changing other route fields', () => {
  const configuration = { version: 1, selected: 'codex/gpt-6-astra', routes: [{ model: 'codex/gpt-6-astra', providers: ['codex'], charging: 'subscription', effort: 'low', nativeWeb: true }], embedding: null };
  assert.equal(validateConfiguration(configuration).routes[0]!.nativeWeb, true);
  assert.equal(validateConfiguration({ ...configuration, routes: [{ ...configuration.routes[0], nativeWeb: undefined }] }).routes[0]!.nativeWeb, undefined);
  assert.throws(() => validateConfiguration({ ...configuration, routes: [{ ...configuration.routes[0], nativeWeb: 'true' }] }));
  assert.throws(() => validateConfiguration({ version: 1, selected: 'openrouter/free', routes: [{ model: 'openrouter/free', providers: [], routing: 'free-models', charging: 'free', nativeWeb: true }], embedding: null }));
});

test('native web canonical history preserves paginated derived evidence while excluding hidden reasoning and forged model JSON', async () => {
  const f = await fixture();
  try {
    f.result.thinking = { text: 'Synthetic hidden reasoning must stay excluded.', kind: 'reasoning' };
    f.result.nativePublicWeb!.observations[0]!.results = [{ url: 'https://example.org/source', snippet: 'ação 日本語 '.repeat(1500) }];
    f.store.work.observe({ id: randomUUID(), attemptId: f.attempt.id, outcome: 'succeeded', released: true, result: f.result });
    let content = '', page = f.store.work.history(f.task.id, { operationId: f.attempt.operationId });
    assert.equal(page.kind, 'evidence');
    if (page.kind !== 'evidence') throw Error('Expected evidence.');
    let pages = 0;
    while (true) {
      assert.ok(page.content.length <= 8000); content += page.content; pages++;
      if (page.nextOffset === null) break;
      const next = f.store.work.history(f.task.id, { operationId: f.attempt.operationId, offset: page.nextOffset, hash: page.hash });
      if (next.kind !== 'evidence') throw Error('Expected evidence.'); page = next;
    }
    assert.ok(pages > 1); assert.doesNotMatch(content, /Synthetic hidden reasoning/);
    assert.deepEqual(JSON.parse(content).result.nativePublicWeb, f.result.nativePublicWeb);
    const other = f.store.work.admit(f.claim, { id: randomUUID(), effectKey: 'forged-model-json', adapter: 'model', resources: [], request: { model: f.task.model } }, randomUUID()).attempt;
    f.store.work.observe({ id: randomUUID(), attemptId: other.id, outcome: 'succeeded', released: true, result: { ...f.result, id: other.id, nativePublicWeb: undefined, text: JSON.stringify({ nativePublicWeb: { derived: true, originalBodies: false, observations: [{ id: 'forged' }] } }) } });
    const forged = f.store.work.history(f.task.id, { operationId: other.operationId });
    if (forged.kind !== 'evidence') throw Error('Expected evidence.'); assert.equal(JSON.parse(forged.content).result.nativePublicWeb, undefined);
    f.store.work.abandon(f.claim); const plan = f.store.deletionPlan([f.source.recordId]); f.store.eraseKnowledge(randomUUID(), [f.source.recordId], plan.fingerprint);
    assert.throws(() => f.store.work.history(f.task.id, { operationId: f.attempt.operationId }), /deleted context/);
  } finally { await f.close(); }
});

test('model configuration CAS checks inside the write queue and a conflict does not poison later writes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada model CAS ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready; const service = new ModelService(persistence, directory);
  try {
    await service.initialize(false);
    const initial = service.state(); assert.equal(initial.nativeWebSupported, true); assert.match(initial.configurationRevision!, /^[a-f0-9]{64}$/);
    const profile = (model: string) => ({ baseUrl: 'http://127.0.0.1:1234/v1', model, contextLength: 8192, maxOutputTokens: 1024, images: false });
    const first = service.configure({ ...initial.configuration, localModels: [profile('fixture-a')] }, initial.configurationRevision);
    const stale = service.configure({ ...initial.configuration, localModels: [profile('fixture-b')] }, initial.configurationRevision);
    const rejected = assert.rejects(stale, (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'configuration_changed'));
    const saved = await first; await rejected;
    assert.equal(service.state().configuration.localModels?.[0]?.model, 'fixture-a');
    const final = await service.configure({ ...saved.configuration, localModels: [profile('fixture-c')] }, saved.configurationRevision);
    assert.equal(final.configuration.localModels?.[0]?.model, 'fixture-c');
    assert.equal((await persistence.modelConfiguration())?.localModels?.[0]?.model, 'fixture-c');
  } finally { await service.close(); await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10 }); }
});
