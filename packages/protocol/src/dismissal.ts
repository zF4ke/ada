import type { LocalState, Snapshot } from './index.ts';
import type { Task } from './work.ts';

type Pending = Pick<LocalState, 'outbox' | 'controls' | 'draftTargetId' | 'draft'>;
export function protectedTaskIds(tasks: Task[], pending: Pending) {
  const protectedIds = new Set(tasks.filter(task => !['completed', 'failed', 'stopped'].includes(task.status)).map(task => task.id));
  for (const entry of pending.controls ?? []) if (!entry.error) protectedIds.add(entry.command.taskId);
  for (const entry of pending.outbox) if (entry.command.targetTaskId) protectedIds.add(entry.command.targetTaskId);
  if (pending.draftTargetId && pending.draft.trim()) protectedIds.add(pending.draftTargetId);
  const parents = new Map(tasks.map(task => [task.id, task.parentId]));
  for (const id of [...protectedIds]) {
    let parent = parents.get(id); const seen = new Set<string>();
    while (parent && !seen.has(parent)) { seen.add(parent); protectedIds.add(parent); parent = parents.get(parent); }
  }
  return protectedIds;
}
export function dismissalPolicy(snapshot: Snapshot, pending: Pending) {
  const protectedIds = protectedTaskIds(snapshot.tasks ?? [], pending);
  const queued = new Set(pending.outbox.map(entry => entry.command.commandId));
  const handling = new Map(snapshot.handling?.map(item => [item.commandId, item]));
  const protectedSources = new Set((snapshot.tasks ?? []).filter(task => protectedIds.has(task.id) && task.sourceCommandId).map(task => task.sourceCommandId!));
  const protectedInputs = new Set([...queued, ...protectedSources]);
  for (const item of handling.values()) if ((!item.stopped && !['handled', 'failed', 'needs_input'].includes(item.status)) || item.taskIds.some(taskId => protectedIds.has(taskId))) protectedInputs.add(item.commandId);
  return {
    protectedTaskIds: protectedIds,
    protectedInputIds: protectedInputs,
    task(task: Task, bulk = false) {
      return task.purpose !== 'memory-review' && ['completed', 'failed', 'stopped'].includes(task.status) && (!bulk || task.status !== 'failed') && !protectedIds.has(task.id);
    },
    input(id: string) {
      return handling.has(id) && !protectedInputs.has(id);
    },
  };
}
export function canDismissTask(task: Task, snapshot: Snapshot, pending: Pending, bulk = false) {
  return dismissalPolicy(snapshot, pending).task(task, bulk);
}
export function canDismissInput(id: string, snapshot: Snapshot, pending: Pending) {
  return dismissalPolicy(snapshot, pending).input(id);
}
