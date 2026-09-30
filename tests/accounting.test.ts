import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { AccountingReconciler } from '../apps/server/src/models/accounting.ts';
import { ModelCredentials } from '../apps/server/src/models/credentials.ts';
import { OpenRouter, unknownUsage } from '../apps/server/src/models/openrouter.ts';
import type { AccountingHistory } from '../packages/protocol/src/costs.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

test('recovery repairs the terminal-finalizer crash window and provider Retry-After survives restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada accounting backoff ')), path = join(directory, 'ada.sqlite');
  let persistence = new Persistence(path); await persistence.ready;
  let clock = Date.now(), calls = 0;
  const ids = [randomUUID(), randomUUID()];
  const credentials = new ModelCredentials(directory, 'fixture-key'); await credentials.load();
  const adapter = new OpenRouter(async () => { calls++; return new Response('', { status: 429, headers: { 'Retry-After': '3600' } }); });
  let reconciler = new AccountingReconciler(persistence, adapter, credentials, undefined, () => new Date(clock));
  try {
    for (const id of ids) await persistence.beginModelAttempt({ id, model: 'fixture/openrouter', providerId: `gen-${id}`, startedAt: new Date(clock).toISOString(), status: 'complete', text: 'Already complete', usage: unknownUsage(), accountingPending: true }, id);
    assert.deepEqual(await persistence.accounting({ method: 'due', now: new Date(clock).toISOString() }), [], 'Do not race the live finalizer.');
    await reconciler.close(); await persistence.close();
    persistence = new Persistence(path); await persistence.ready; await persistence.recoverModelAttempts();
    for (const id of ids) { assert.ok((await persistence.modelAttempt(id))?.endedAt); assert.equal((await persistence.modelAttempt(id))?.status, 'complete'); }
    reconciler = new AccountingReconciler(persistence, adapter, credentials, undefined, () => new Date(clock));
    await reconciler.runOnce(); assert.equal(calls, 1); await reconciler.close(); await persistence.close();
    persistence = new Persistence(path); await persistence.ready;
    reconciler = new AccountingReconciler(persistence, adapter, credentials, undefined, () => new Date(clock));
    clock += 61_000; await reconciler.runOnce(); assert.equal(calls, 1, 'Another pending request cannot bypass provider backoff after restart.');
    clock += 3_600_000; await reconciler.runOnce(); assert.equal(calls, 2);
  } finally { await reconciler.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

test('delayed accounting survives a crash, retries 404 and 429, retains evidence and never repeats inference', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada accounting restart ')), path = join(directory, 'ada.sqlite');
  let persistence = new Persistence(path); await persistence.ready;
  let clock = Date.now(), calls = 0;
  const id = randomUUID();
  await persistence.beginModelAttempt({ id, model: 'fixture/openrouter', providerId: 'gen-fixture', startedAt: new Date(clock).toISOString(), status: 'running', text: 'Partial output', usage: unknownUsage() }, id);
  await persistence.close(); // No finalizer ran before this simulated crash.
  persistence = new Persistence(path); await persistence.ready; await persistence.recoverModelAttempts();
  const credentials = new ModelCredentials(directory, 'fixture-key'); await credentials.load();
  const adapter = new OpenRouter(async (url, request) => {
    assert.match(String(url), /\/generation\?id=gen-fixture$/); assert.equal(request?.body, undefined);
    calls++; if (calls === 1) return new Response('', { status: 404 }); if (calls === 2) return new Response('', { status: 429, headers: { 'Retry-After': '60' } });
    return Response.json({ data: { id: 'gen-fixture', native_tokens_prompt: 10, native_tokens_completion: 2, ...(calls >= 4 ? { total_cost: 0 } : {}) } });
  });
  const reconciler = new AccountingReconciler(persistence, adapter, credentials, undefined, () => new Date(clock));
  try {
    assert.equal((await persistence.modelAttempt(id))?.accountingPending, true);
    await reconciler.runOnce(); assert.equal(calls, 1);
    await reconciler.runOnce(); assert.equal(calls, 1, 'Backoff avoids another provider lookup.');
    for (let i = 0; i < 4; i++) { clock += 3_600_001; await reconciler.runOnce(); }
    const result = await persistence.modelAttempt(id);
    assert.equal(calls, 5); assert.equal(result?.status, 'interrupted'); assert.equal(result?.text, 'Partial output');
    assert.equal(result?.usage.cost, 0); assert.equal(result?.accountingPending, false);
    const history = await persistence.accounting({ method: 'history', id }) as AccountingHistory;
    assert.equal(history.reports.length, 3, 'Repeated identical zero reports do not duplicate evidence.');
    assert.equal(history.reports[0]?.usage.native?.cost, 0);
    assert.equal(history.reports.at(-1)?.origin, 'stream');
    await reconciler.runOnce(); assert.equal(calls, 5);
    const total = (await persistence.costs(new Date(clock - 86_400_000).toISOString())).total;
    assert.equal(total.requests, 1); assert.equal(total.known, 1); assert.equal(total.usd, 0);
  } finally { await reconciler.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

test('contradictory cost remains unresolved and is retained separately from unsupported routes and missing IDs', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada accounting conflict '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let clock = Date.now(), cost = .1, calls = 0;
  const credentials = new ModelCredentials(directory, 'fixture-key'); await credentials.load();
  const adapter = new OpenRouter(async () => { calls++; return Response.json({ data: { id: 'gen-one', total_cost: cost } }); });
  const reconciler = new AccountingReconciler(persistence, adapter, credentials, undefined, () => new Date(clock));
  const id = randomUUID(), base: ModelAttempt = { id, model: 'fixture/first-route', providerId: 'gen-one', startedAt: new Date(clock).toISOString(), endedAt: new Date(clock).toISOString(), status: 'complete', text: 'Output stays intact', usage: unknownUsage(), accountingPending: true };
  try {
    await persistence.beginModelAttempt(base, id);
    for (const [model, providerId] of [['fixture/no-id', undefined], ['codex/gpt-6.1-sol', 'gen-subscription'], ['opencode/muse-spark-1.3-contributor-free', 'gen-cli']] as const) {
      const attemptId = randomUUID(); await persistence.beginModelAttempt({ ...base, id: attemptId, model, providerId, accountingPending: false, usage: { ...unknownUsage(), ...(model.startsWith('codex/') ? { billing: 'subscription' } : {}) } }, attemptId);
    }
    await reconciler.runOnce(); cost = .2; clock += 61_000; await reconciler.runOnce();
    const result = await persistence.modelAttempt(id);
    assert.equal(calls, 2); assert.equal(result?.accounting?.conflict, true); assert.equal(result?.usage.cost, null);
    assert.equal(result?.usage.accounting, 'unknown'); assert.equal(result?.text, base.text);
    const history = await persistence.accounting({ method: 'history', id }) as AccountingHistory;
    assert.deepEqual(history.reports.map(report => report.usage.cost), [.2, .1, null]);
    const total = (await persistence.costs(new Date(Date.now() - 60_000).toISOString())).total;
    assert.equal(total.requests, 4); assert.equal(total.conflicts, 1); assert.equal(total.subscription, 1); assert.equal(total.unsupported, 1); assert.equal(total.unknown, 2); assert.equal(total.usd, 0);
    assert.equal((await persistence.modelAttempt(id))?.model, 'fixture/first-route', 'The saved provider request identity survives route changes.');
  } finally { await reconciler.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

test('closing reconciliation aborts a lookup and preserves durable pending state for restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada accounting stop '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const id = randomUUID();
  await persistence.beginModelAttempt({ id, model: 'fixture/openrouter', providerId: 'gen-stopped', startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), status: 'interrupted', text: 'Retained', usage: unknownUsage(), accountingPending: true }, id);
  const credentials = new ModelCredentials(directory, 'fixture-key'); await credentials.load();
  let sent!: () => void; const started = new Promise<void>(resolve => { sent = resolve; });
  const reconciler = new AccountingReconciler(persistence, new OpenRouter(async (_url, input) => { sent(); return new Promise<Response>((_resolve, reject) => { input!.signal!.addEventListener('abort', () => reject(new Error('Stopped')), { once: true }); }); }), credentials);
  try {
    const pending = reconciler.runOnce(); await started; await reconciler.close(); await pending;
    assert.equal((await persistence.modelAttempt(id))?.accountingPending, true);
    assert.equal((await persistence.modelAttempt(id))?.status, 'interrupted');
  } finally { await reconciler.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
