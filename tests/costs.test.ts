import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../apps/server/src/store.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

test('costs retain charges from failed calls, distinguish zero, missing and pending, and respect local midnight', () => {
  const store = new ConversationStore(':memory:');
  const now = Date.now();
  const boundary = now - 12 * 60 * 60 * 1000;
  const dayStart = new Date(boundary).toISOString();
  const before = new Date(boundary - 1).toISOString();
  const after = new Date(boundary + 1).toISOString();
  const add = (model: string, cost: number | null, status: ModelAttempt['status'], startedAt = after, accountingPending = false) => {
    const attempt: ModelAttempt = { id: randomUUID(), model, startedAt, status, accountingPending, text: 'Must not be returned by the costs API', usage: { cost, accounting: cost === null ? 'unknown' : 'observed', inputTokens: null, outputTokens: null } };
    store.beginModelAttempt(attempt, attempt.id);
    return attempt;
  };
  try {
    assert.deepEqual(store.costs(dayStart).total, { usd: 0, requests: 0, known: 0, pending: 0, unknown: 0 });
    add('free', 0, 'complete');
    add('paid', .25, 'failed');
    add('paid', 1, 'interrupted', before);
    add('paid', .125, 'complete', dayStart);
    add('paid', null, 'failed');
    const late = add('paid', null, 'complete', undefined, true);
    add('paid', null, 'running');
    add('openai/text-embedding-3-small', .000002, 'complete');
    let result = store.costs(dayStart);
    assert.equal(result.today.requests, 7);
    assert.equal(result.total.requests, 8);
    assert.equal(result.total.known, 5);
    assert.equal(result.total.pending, 2);
    assert.equal(result.total.unknown, 1);
    assert.equal(result.total.usd, 1.375002);
    assert.equal(result.today.usd, .375002);
    assert.equal(result.models.find(row => row.model === 'free')?.total.known, 1);
    assert.equal(result.models.find(row => row.kind === 'embedding')?.total.usd, .000002);
    assert.equal(JSON.stringify(result).includes('Must not be returned'), false);
    store.saveModelAttempt({ ...late, accountingPending: false, usage: { ...late.usage, cost: .125, accounting: 'observed' } });
    result = store.costs(dayStart);
    assert.equal(result.total.requests, 8, 'Late accounting updates one request rather than adding another');
    assert.equal(result.total.usd, 1.500002);
    assert.equal(result.total.pending, 1);
    assert.throws(() => store.costs('yesterday'));
    assert.throws(() => store.costs(new Date(now + 24 * 60 * 60 * 1000).toISOString()));
  } finally { store.close(); }
});

test('subscription requests are counted separately without inventing zero API charges', () => {
  const store = new ConversationStore(':memory:');
  try {
    const startedAt = new Date().toISOString();
    for (const status of ['complete', 'interrupted', 'running'] as const) {
      const id = randomUUID();
      store.beginModelAttempt({ id, model: 'codex/gpt-6-astra', startedAt, status, text: '', usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown', billing: 'subscription' } }, id);
    }
    const total = store.costs(new Date(Date.now() - 60_000).toISOString()).total;
    assert.equal(total.requests, 3); assert.equal(total.subscription, 3); assert.equal(total.known, 0);
    assert.equal(total.unknown, 0); assert.equal(total.pending, 1); assert.equal(total.usd, 0);
  } finally { store.close(); }
});
