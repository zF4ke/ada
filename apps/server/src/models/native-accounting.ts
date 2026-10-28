import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';

/** Native query bodies belong only in the task journal's guarded observation. */
export function nativeAccountingOnly(attempt: ModelAttempt): ModelAttempt {
  if (!attempt.nativePublicWeb) return attempt;
  return { ...attempt, text: '', thinking: undefined, tools: undefined, continuation: undefined,
    nativePublicWeb: { ...attempt.nativePublicWeb, observations: [], observationCount: attempt.nativePublicWeb.observationCount ?? attempt.nativePublicWeb.observations.length } };
}
