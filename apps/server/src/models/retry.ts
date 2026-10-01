import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';

export function unclassifiedConnectionFailure(attempt: ModelAttempt) {
  return attempt.status === 'failed' && !attempt.failure && attempt.error === 'The model connection failed. Partial output and known usage are retained.';
}

export function restartedInference(attempt: ModelAttempt) {
  return attempt.status === 'interrupted' && (attempt.failure?.code === 'server_restarted' ||
    !attempt.failure && attempt.error === 'The server restarted during this attempt. Output and known usage are retained.');
}

export function retryableFailure(failure: ModelAttempt['failure']) {
  if (!failure || ['authentication', 'eligibility', 'capability_unavailable', 'credit_exhausted', 'unsupported_route'].includes(failure.code)) return false;
  return failure.retryable || ['rate_limited', 'connection_lost', 'incomplete_stream', 'codex_disconnected', 'invalid_stream'].includes(failure.code);
}
export function modelRetryDelay(failure: ModelAttempt['failure'], backoff: number) {
  const supplied = failure?.retryAfterMs;
  const provider = typeof supplied === 'number' && Number.isSafeInteger(supplied) && supplied >= 0 ? supplied : failure?.code === 'rate_limited' ? 60_000 : 0;
  return Math.max(provider, backoff);
}
