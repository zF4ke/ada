import type Database from 'better-sqlite3';
import type { Task } from '../../../../packages/protocol/src/work.ts';

export const completionInputWaitReason = 'Reading your newer message before finishing.';

/** Untargeted input may steer any task until the interpreter resolves its meaning. */
export const pendingCompletionInputSql = `EXISTS(SELECT 1 FROM input_command c JOIN input_handling h USING(command_id)
  WHERE h.status IN ('pending','interpreting')
    AND (h.explicit_task_id IS NULL OR h.explicit_task_id IN (t.task_id,t.parent_task_id))
    AND c.rowid>coalesce((SELECT rowid FROM input_command WHERE command_id=t.source_command_id),0)
    AND (t.source_command_id IS NOT NULL OR c.received_at>=t.created_at))`;

export function hasPendingCompletionInput(db: Database.Database, task: Pick<Task, 'id'>): boolean {
  return Boolean(db.prepare(`SELECT 1 FROM task t WHERE t.task_id=? AND ${pendingCompletionInputSql}`).get(task.id));
}

export function deferredCompletion(continuation: unknown) {
  return { ...(continuation && typeof continuation === 'object' && !Array.isArray(continuation) ? continuation : {}), ownerInput: true };
}
