import { randomUUID } from 'node:crypto';
import type { InputCommand } from '../../../../packages/protocol/src/index.ts';
import type { WorkSnapshot } from '../../../../packages/protocol/src/work.ts';

/** Reuse the retained task, but give an explicit resume its currently selected model. */
export async function requestMergeTask(command: InputCommand, model: string, request: (path: string, body?: unknown) => Promise<unknown>) {
  const snapshot = await request('/v1/tasks') as WorkSnapshot;
  const task = snapshot.tasks.find(task => task.id === command.commandId);
  if (!task) await request('/v1/tasks/command', { kind: 'start', commandId: command.commandId, taskId: command.commandId, model, goal: command.content });
  else if (['waiting', 'failed', 'stopped'].includes(task.status)) await request('/v1/tasks/command', {
    kind: 'resume', commandId: randomUUID(), taskId: task.id, revision: task.revision, model,
  });
}
