import type { Task, TaskProgress } from '../../../../packages/protocol/src/work.ts';
import { progressLabel } from './progress-labels.ts';

export type ProgressAttempt = { adapter: string; outcome: string; at: string; retryAt: string | null; text: string | null; released: number; sentAt: string | null; liveShell: number; pluginProgress?: string | null };
type ProgressMessage = { at: string; text: string };
export const taskProgressPolicy = { recentAttempts: 80, retainedMessages: 50, recentItems: 6, milestones: 5,
  milestoneNarratives: 1, standaloneNarratives: 4, narrativeCharacters: 280, similarityThreshold: .65 } as const;

/** Project durable execution facts into status without inspecting tool arguments. */
export function projectTaskProgress(task: Pick<Task, 'intent' | 'status'>, rows: ProgressAttempt[], messages: ProgressMessage[]): TaskProgress {
  const items: TaskProgress = [], narratives: string[] = [];
  const hasMilestones = rows.some(row => row.outcome === 'succeeded' && row.released && Boolean(progressLabel(row.adapter, false, row.pluginProgress)));
  const latestModel = rows.find(row => row.adapter === 'model');
  const continuing = task.intent === 'run' && (task.status === 'ready' || task.status === 'running');
  if (latestModel && continuing) {
    if (latestModel.outcome === 'pending') items.push({ at: latestModel.at, text: 'Thinking', state: 'active' });
    else if (latestModel.outcome === 'failed' && latestModel.retryAt) items.push({ at: latestModel.at, text: 'Retrying after a model error', state: 'retrying' });
  }
  const toolsContinuing = task.intent === 'run' && !['completed', 'failed', 'stopped', 'recovering'].includes(task.status);
  for (const row of rows) if (row.adapter !== 'model' && toolsContinuing && !row.released && (row.liveShell || row.outcome === 'pending' && row.sentAt)) {
    const label = progressLabel(row.adapter, true, row.pluginProgress);
    if (label && !items.some(item => item.state === 'active' && item.text === label) && items.length < taskProgressPolicy.recentItems) items.push({ at: row.at, text: label, state: 'active' });
  }
  let milestones = 0;
  const words = (value: string) => new Set(value.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []);
  for (const row of rows) {
    if (items.length >= taskProgressPolicy.recentItems) break;
    if (row.adapter === 'report_task_progress' && row.outcome === 'succeeded' && row.text) {
      items.push({ at: row.at, text: row.text, state: 'done', message: true }); continue;
    }
    if (row.adapter !== 'model') {
      if (row.outcome !== 'succeeded' || !row.released || milestones === taskProgressPolicy.milestones) continue;
      const label = progressLabel(row.adapter, false, row.pluginProgress);
      if (!label || items.some(item => item.text === label)) continue;
      items.push({ at: row.at, text: label, state: 'done' }); milestones++; continue;
    }
    if (row.outcome !== 'succeeded' || task.status === 'completed' || narratives.length === (hasMilestones ? taskProgressPolicy.milestoneNarratives : taskProgressPolicy.standaloneNarratives)) continue;
    const text = row.text?.trim().replace(/\s+/g, ' ');
    if (!text) continue;
    const candidate = words(text);
    if (narratives.some(previous => {
      const seen = words(previous), shared = [...candidate].filter(word => seen.has(word)).length;
      return shared / Math.max(1, Math.min(candidate.size, seen.size)) > taskProgressPolicy.similarityThreshold;
    })) continue;
    narratives.push(text);
    items.push({ at: row.at, text: text.slice(0, taskProgressPolicy.narrativeCharacters), state: 'done' });
  }
  for (const message of messages) if (!items.some(item => item.message && item.at === message.at && item.text === message.text))
    items.push({ ...message, state: 'done', message: true });
  return items.sort((a, b) => Number(b.state === 'active' || b.state === 'retrying') - Number(a.state === 'active' || a.state === 'retrying') || b.at.localeCompare(a.at));
}
