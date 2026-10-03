import type { Task } from '../../../packages/protocol/src/work.ts';

export function openTaskCount(tasks: Task[]) {
  return tasks.filter(task => task.purpose !== 'memory-review' && !task.parentId && !['completed', 'failed', 'stopped'].includes(task.status) && task.intent !== 'stop' && task.intent !== 'pause').length;
}

/** Compare committed task snapshots so startup history does not trigger old notifications. */
export class TaskAttention {
  private previous?: Map<string, Task['status']>;
  finished(tasks: Task[]) {
    const roots = tasks.filter(task => task.purpose !== 'memory-review' && !task.parentId);
    const finished = this.previous ? roots.filter(task => (['completed', 'failed'].includes(task.status) || task.status === 'waiting' && Boolean((task.continuation as { ownerQuestion?: string } | null)?.ownerQuestion)) && this.previous!.get(task.id) !== task.status) : [];
    this.previous = new Map(roots.map(task => [task.id, task.status]));
    return finished;
  }
}
