import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';

export const modelRetryPolicy = { initialDelayMs: 500, maximumDelayMs: 60_000, rateLimitDelayMs: 60_000, taskJitterMs: 250 } as const;

/** Count consecutive connection failures, rather than successful calls or semantic corrections. */
export function connectionRetryDelay(failures: number) {
  const maximumExponent = Math.ceil(Math.log2(modelRetryPolicy.maximumDelayMs / modelRetryPolicy.initialDelayMs));
  return Math.min(modelRetryPolicy.maximumDelayMs,
    modelRetryPolicy.initialDelayMs * 2 ** Math.min(Math.max(failures - 1, 0), maximumExponent));
}

export function unclassifiedConnectionFailure(attempt: ModelAttempt) {
  return attempt.status === 'failed' && !attempt.failure && attempt.error === 'The model connection failed. Partial output and known usage are retained.';
}

export function restartedInference(attempt: ModelAttempt) {
  return attempt.status === 'interrupted' && (attempt.failure?.code === 'server_restarted' ||
    !attempt.failure && attempt.error === 'The server restarted during this attempt. Output and known usage are retained.');
}

export function codexQuotaExhausted(attempt: Pick<ModelAttempt, 'failure' | 'error'>) {
  return attempt.failure?.code === 'codex_usageLimitExceeded' || attempt.failure?.code === 'codex_unavailable' && attempt.error === 'Your Codex allowance is currently exhausted.';
}

export function retryableFailure(failure: ModelAttempt['failure']) {
  if (!failure || ['authentication', 'eligibility', 'capability_unavailable', 'credit_exhausted', 'unsupported_route'].includes(failure.code)) return false;
  return failure.retryable || ['rate_limited', 'codex_usageLimitExceeded', 'connection_lost', 'incomplete_stream', 'codex_disconnected', 'invalid_stream'].includes(failure.code);
}
export function modelRetryDelay(failure: ModelAttempt['failure'], backoff: number) {
  const supplied = failure?.retryAfterMs;
  const provider = typeof supplied === 'number' && Number.isSafeInteger(supplied) && supplied >= 0 ? supplied : ['rate_limited', 'codex_usageLimitExceeded', 'codex_unavailable'].includes(failure?.code ?? '') ? modelRetryPolicy.rateLimitDelayMs : 0;
  return Math.max(provider, backoff);
}
