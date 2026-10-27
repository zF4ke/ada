import type { EventEmitter } from 'node:events';
import type { Task } from '../../../../packages/protocol/src/work.ts';

/** Ordinary progress cannot create a legacy task answer. Startup still catches up retained findings. */
export function connectTaskFollowThrough(work: Pick<EventEmitter, 'on' | 'off'>, followThrough: { kick(): void }) {
  const completed = (task: Task) => {
    if (!task.sourceCommandId || task.parentId || task.purpose === 'memory-review' || !['completed', 'failed'].includes(task.status) || task.intent !== 'run') return;
    const summary = (task.continuation as { result?: { summary?: unknown } } | null)?.result?.summary;
    if (typeof summary === 'string' && summary.trim()) return;
    followThrough.kick();
  };
  work.on('terminal', completed);
  return () => work.off('terminal', completed);
}
