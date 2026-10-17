import type { Task } from '../../../../packages/protocol/src/work.ts';

export const continuationFields = ['ownerQuestion', 'ownerQuestionId', 'ownerQuestionMode', 'ownerQuestionOptions', 'browserOwner', 'answerDelivery', 'providerFailure'] as const;
const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** Public task state excludes model messages, proposals, and private working context. */
export function presentTask(task: Task): Task {
  const state = object(task.continuation);
  if (!state) return { ...task, continuation: null };
  const direct = object(state.directToolkit), result = object(state.result);
  return { ...task, continuation: {
    ...Object.fromEntries(continuationFields.filter(key => state[key] !== undefined).map(key => [key, state[key]])),
    ...(direct ? { directToolkit: { application: direct.application } } : {}),
    ...(result ? { result: direct ? result : { summary: result.summary, files: result.files } } : {}),
  } };
}
