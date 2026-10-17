import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionRetryDelay, modelRetryDelay, modelRetryPolicy } from '../apps/server/src/models/retry.ts';
import { codexTurnError } from '../apps/server/src/codex/errors.ts';
import { retryableModelResult } from '../apps/server/src/work/coordinator.ts';

test('connection backoff starts promptly and honors provider retry deadlines', () => {
  assert.deepEqual([1, 2, 3].map(connectionRetryDelay), [500, 1000, 2000]);
  assert.equal(connectionRetryDelay(100), modelRetryPolicy.maximumDelayMs);
  assert.equal(modelRetryDelay({ code: 'rate_limited', retryable: true }, connectionRetryDelay(1)), modelRetryPolicy.rateLimitDelayMs);
  assert.equal(modelRetryDelay({ code: 'rate_limited', retryable: true, retryAfterMs: 93_000 }, connectionRetryDelay(1)), 93_000);
  assert.equal(modelRetryDelay({ code: 'invalid_tool', retryable: false }, 0), 0);
});

test('Codex allowance exhaustion retries after a bounded delay and legacy quota blocks remain recoverable', () => {
  const error = codexTurnError('usageLimitExceeded');
  assert.equal(error.retryable, true);
  assert.equal(modelRetryDelay({ code: error.code, retryable: error.retryable }, 500), 60_000);
  for (const [code, message, expected] of [
    ['codex_usageLimitExceeded', 'Your Codex allowance is exhausted. Retry when it resets.', true],
    ['codex_unavailable', 'Your Codex allowance is currently exhausted.', true],
    ['codex_unavailable', 'Sign in to Codex with your ChatGPT account.', false],
    ['codex_unauthorized', 'Authentication rejected.', false],
  ] as const) assert.equal(retryableModelResult({ id: 'fixture', model: 'codex/gpt-6.1-sol', status: 'failed', startedAt: new Date().toISOString(), text: '',
    usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' }, error: message, failure: { code, retryable: false } }), expected);
});
