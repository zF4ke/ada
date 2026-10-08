import { setTimeout as delay } from 'node:timers/promises';
import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';

type Attempts = { attempt(id: string): Promise<ModelAttempt | undefined>; settle?(id: string): Promise<void> };
const fallbackPollMilliseconds = 250;

/** Await owned inference directly. Poll only adapters without a completion signal. */
export async function waitForModelAttempt(models: Attempts, initial: ModelAttempt, signal: AbortSignal): Promise<ModelAttempt> {
  let result = initial;
  if (result.status !== 'running') return result;
  if (models.settle) {
    signal.throwIfAborted();
    let abort: (() => void) | undefined;
    try {
      await Promise.race([models.settle(initial.id), new Promise<never>((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      })]);
    } finally { if (abort) signal.removeEventListener('abort', abort); }
    signal.throwIfAborted();
    result = await models.attempt(initial.id) ?? result;
  }
  while (result.status === 'running') {
    await delay(fallbackPollMilliseconds, undefined, { signal });
    result = await models.attempt(initial.id) ?? result;
  }
  return result;
}
