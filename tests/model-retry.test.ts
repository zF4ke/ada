import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionRetryDelay, modelRetryDelay, modelRetryPolicy } from '../apps/server/src/models/retry.ts';

test('connection backoff starts promptly and honors provider retry deadlines', () => {
  assert.deepEqual([1, 2, 3].map(connectionRetryDelay), [500, 1000, 2000]);
  assert.equal(connectionRetryDelay(100), modelRetryPolicy.maximumDelayMs);
  assert.equal(modelRetryDelay({ code: 'rate_limited', retryable: true }, connectionRetryDelay(1)), modelRetryPolicy.rateLimitDelayMs);
  assert.equal(modelRetryDelay({ code: 'rate_limited', retryable: true, retryAfterMs: 93_000 }, connectionRetryDelay(1)), 93_000);
  assert.equal(modelRetryDelay({ code: 'invalid_tool', retryable: false }, 0), 0);
});
