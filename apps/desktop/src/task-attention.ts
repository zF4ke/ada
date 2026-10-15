import type { Task } from '../../../packages/protocol/src/work.ts';

export function openTaskCount(tasks: Task[]) {
  return tasks.filter(task => task.purpose !== 'memory-review' && !task.parentId && !['completed', 'failed', 'stopped'].includes(task.status) && task.intent !== 'stop' && task.intent !== 'pause').length;
}
