import type { Task } from '../../../packages/protocol/src/work.ts';

export function openTaskCount(tasks: Task[]) {
  return tasks.filter(task => !task.parentId && !['completed', 'failed', 'stopped'].includes(task.status) && task.intent !== 'stop').length;
}

/** Compare committed task snapshots so startup history does not trigger old notifications. */
export class TaskAttention {
  private previous?: Map<string, Task['status']>;
  completed(tasks: Task[]) {
    const roots = tasks.filter(task => !task.parentId);
    const completed = this.previous ? roots.filter(task => task.status === 'completed' && this.previous!.get(task.id) !== 'completed') : [];
    this.previous = new Map(roots.map(task => [task.id, task.status]));
    return completed;
  }
}
