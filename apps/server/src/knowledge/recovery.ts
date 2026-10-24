import { setTimeout as delay } from 'node:timers/promises';
import { ModelError } from '../models/json.ts';

export const embeddingRecoveryPolicy = { maximumAttempts: 3, cooldownMs: 30_000, maximumDelayMs: 2000 } as const;

/** Only known transport failures and explicitly retryable provider responses get automatic retries. */
export function transientEmbeddingFailure(error: unknown) {
  if (error instanceof ModelError) return error.retryable;
  if (!(error instanceof Error) || error.name === 'AbortError') return false;
  const code = (error as Error & { code?: string; cause?: { code?: string } }).code ?? (error as Error & { cause?: { code?: string } }).cause?.code;
  return ['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET'].includes(code ?? '') ||
    /fetch failed|network error|socket hang up|temporar(?:y|ily)|provider outage|\bHTTP (?:408|429|50[234])\b/i.test(error.message);
}

export async function recoverEmbedding<T>(operation: (attempt: number) => Promise<T>, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try { return await operation(attempt); }
    catch (error) {
      signal.throwIfAborted();
      if (!transientEmbeddingFailure(error) || attempt + 1 >= embeddingRecoveryPolicy.maximumAttempts) throw error;
      await delay(Math.min(embeddingRecoveryPolicy.maximumDelayMs, error instanceof ModelError && error.retryAfterMs !== undefined ? error.retryAfterMs : 100 * 3 ** attempt), undefined, { signal });
    }
  }
}
