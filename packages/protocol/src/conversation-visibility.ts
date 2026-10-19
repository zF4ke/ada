import type { Snapshot } from './index.ts';
import type { Task } from './work.ts';

/** The task's final Markdown is already an owner-facing answer. Preserve it verbatim. */
export function taskAnswerText(task: Task): string | undefined {
  const summary = (task.continuation as { result?: { summary?: unknown } } | null)?.result?.summary;
  return ['completed', 'failed'].includes(task.status) && typeof summary === 'string' && summary.trim() ? summary : undefined;
}

/** Legacy composed replies suppress only fallback answers, never a retained final task answer. */
export function conversationTaskAnswers(snapshot: Snapshot): Task[] {
  const replied = new Set(snapshot.handling?.flatMap(handling => handling.taskReplies?.map(reply => reply.taskId) ?? []));
  return (snapshot.tasks ?? []).filter(task => !task.parentId && task.purpose !== 'memory-review' &&
    ['completed', 'failed'].includes(task.status) && (!replied.has(task.id) || taskAnswerText(task) !== undefined));
}

export function taskAnswerDismissed(task: Task, dismissed: ReadonlySet<string>, dismissedTaskAnswers: ReadonlySet<string>): boolean {
  return task.sourceCommandId ? dismissed.has(task.sourceCommandId) : dismissedTaskAnswers.has(task.id);
}

export function hasConversationMessages(snapshot: Snapshot, dismissed: ReadonlySet<string>, dismissedTaskAnswers: ReadonlySet<string>, history = false): boolean {
  return snapshot.messages.some(message => dismissed.has(message.commandId) === history) ||
    conversationTaskAnswers(snapshot).some(task => taskAnswerDismissed(task, dismissed, dismissedTaskAnswers) === history);
}

export function taskAnswerMatches(task: Task, query: string): boolean {
  const state = task.continuation as { result?: { summary?: string; files?: { path: string }[] } } | null;
  const text = [task.goal, task.waitReason ?? '', state?.result?.summary ?? '', ...(state?.result?.files?.map(file => file.path) ?? [])];
  return text.some(value => value.toLowerCase().includes(query.trim().toLowerCase()));
}
