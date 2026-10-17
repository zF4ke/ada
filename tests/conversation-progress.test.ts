import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InterpretationProgress } from '../apps/server/src/conversation/progress.ts';
import { waitForModelAttempt } from '../apps/server/src/models/wait.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { InterpretationJob } from '../apps/server/src/conversation/store.ts';

const job = (): InterpretationJob => ({ commandId: 'source', content: 'Private input', receivedAt: new Date().toISOString(),
  sourceRevisionId: 'revision', targetId: null, attemptId: 'attempt', attemptNumber: 2,
  request: { id: 'attempt', model: 'model', tools: [], messages: [{ role: 'user', content: 'Private context' }] } });
const attempt = (): ModelAttempt => ({ id: 'attempt', model: 'model', status: 'running', startedAt: new Date().toISOString(),
  text: 'Private draft', usage: { inputTokens: 123, outputTokens: null, cost: null, accounting: 'unknown' },
  progress: { phase: 'reasoning', updatedAt: new Date().toISOString() } });

test('conversation stages show model progress and retrieval without exposing private model content', async () => {
  const progress = new InterpretationProgress(), current = job();
  progress.stage(current, 'preparing');
  const first = await progress.read(async () => attempt());
  progress.stage(current, 'waiting');
  const thinking = await progress.read(async () => attempt());
  assert.equal(thinking[0]?.phase, 'reasoning');
  assert.equal(thinking[0]?.inputTokens, 123);
  assert.equal(thinking[0]?.startedAt, first[0]?.startedAt);
  progress.stage(current, 'retrieving', 'search_knowledge');
  assert.equal((await progress.read(async () => attempt()))[0]?.phase, 'retrieving');
  assert.equal(JSON.stringify(thinking).includes('Private'), false);
  progress.clear(current.commandId);
  assert.deepEqual(await progress.read(async () => attempt()), []);
});

test('retry progress exposes the retained provider failure only while waiting to retry', async () => {
  const progress = new InterpretationProgress(), current = job(), failure = { code: 'codex_usageLimitExceeded', message: 'Your Codex allowance is currently exhausted.' };
  Object.assign(current.request!, { providerFailure: failure, retryReason: 'rate_limited' });
  progress.stage(current, 'retrying');
  assert.deepEqual((await progress.read(async () => undefined))[0]?.failure, failure);
  progress.stage(current, 'waiting');
  assert.equal((await progress.read(async () => undefined))[0]?.failure, undefined, 'An active new request must not retain the old error.');
});

test('awaiting owned inference reads committed model state once instead of polling storage', async () => {
  let reads = 0;
  const initial = attempt(), final = { ...initial, status: 'complete' as const };
  const result = await waitForModelAttempt({ settle: async () => {}, attempt: async () => { reads++; return final; } }, initial, new AbortController().signal);
  assert.equal(result, final); assert.equal(reads, 1);
});

test('Stop releases a completion wait even if the provider has not settled yet', async () => {
  const control = new AbortController();
  const result = waitForModelAttempt({ settle: () => new Promise(() => {}), attempt: async () => attempt() }, attempt(), control.signal);
  control.abort();
  await assert.rejects(result, error => error instanceof Error && error.name === 'AbortError');
});
