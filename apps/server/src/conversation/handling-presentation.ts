import type { Handling } from '../../../../packages/protocol/src/interpretation.ts';

/** Public conversation state excludes durable inference requests and scheduler bookkeeping. */
export function publicHandling(value: Handling): Handling {
  return {
    commandId: value.commandId, revision: value.revision, status: value.status,
    ...(value.recallIds ? { recallIds: value.recallIds } : {}),
    consequences: value.consequences, taskIds: value.taskIds,
    ...(value.deliveries ? { deliveries: value.deliveries } : {}),
    ...(value.taskReplies !== undefined ? { taskReplies: value.taskReplies } : {}),
    ...(value.knowledgeIds !== undefined ? { knowledgeIds: value.knowledgeIds } : {}),
    ...(value.error !== undefined ? { error: value.error } : {}),
    ...(value.deleted !== undefined ? { deleted: value.deleted } : {}),
    ...(value.retryAt !== undefined ? { retryAt: value.retryAt } : {}),
    ...(value.stopped !== undefined ? { stopped: value.stopped } : {}),
  };
}
