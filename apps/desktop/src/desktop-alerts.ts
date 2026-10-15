import type { ConversationEvent, Snapshot } from '../../../packages/protocol/src/index.ts';
import { defaultAlerts, type AlertPreferences, type AlertLedger } from '../../../packages/protocol/src/desktop-alerts.ts';
import { taskQuestion } from '../../../packages/protocol/src/questions.ts';
import type { LocalStateStore } from './local-state.ts';
export type DesktopAlert = { kind: 'tasks' | 'messages'; text: string; failed?: boolean; question?: boolean };
/** Commit claims before native effects. Snapshots establish a baseline, never alerts. */
export class DesktopAlerts {
  private tail: Promise<void> = Promise.resolve();
  constructor(private local: LocalStateStore, private foreground: () => boolean, private deliver: (alert: DesktopAlert, preferences: AlertPreferences) => void, private badge: (count: number) => void) {}
  private queue(work: () => Promise<void>) { const next = this.tail.then(work); this.tail = next.catch(() => {}); return next; }
  seed(host: string, snapshot: Snapshot) { return this.queue(async () => {
    await this.local.change(state => {
      const previous = state.alertLedger?.[host];
      const claims = new Set(previous?.claims ?? []);
      for (const task of snapshot.tasks ?? []) {
        if (task.status === 'completed' || task.status === 'failed') claims.add(`t:${task.id}`);
        const question = taskQuestion(task);
        if (question) claims.add(`q:${task.id}:${question.id}`);
      }
      for (const handling of snapshot.handling ?? []) handling.consequences.forEach((item, ordinal) => { if (item.kind === 'reply' || item.kind === 'clarify') { claims.add(`m:${handling.commandId}:${ordinal}`); const task = handling.taskReplies?.find(reply => reply.ordinal === ordinal); if (task) claims.add(`t:${task.taskId}`); } });
      return { ...state, alertLedger: { ...state.alertLedger, [host]: { cursor: Math.max(previous?.cursor ?? 0, snapshot.sequence), claims: [...claims], unread: this.foreground() ? 0 : previous?.unread ?? 0 } } };
    });
    this.badge(this.local.read().alertLedger?.[host]?.unread ?? 0);
  }); }
  event(host: string, event: ConversationEvent) { return this.queue(async () => {
    const alerts: DesktopAlert[] = [];
    await this.local.change(state => {
      const previous = state.alertLedger?.[host];
      if (!previous || event.sequence <= previous.cursor) return state;
      const ledger: AlertLedger = { ...previous, claims: [...previous.claims], cursor: event.sequence };
      const claim = (id: string) => { if (ledger.claims.includes(id)) return false; ledger.claims.push(id); return true; };
      if (event.kind === 'task.changed') {
        const task = event.task;
        if (!task.parentId && task.purpose !== 'memory-review' && task.intent !== 'stop' && task.intent !== 'pause' && (task.status === 'completed' || task.status === 'failed') && claim(`t:${task.id}`)) alerts.push({ kind: 'tasks', text: task.goal, failed: task.status === 'failed' });
        const question = taskQuestion(task);
        if (question && task.purpose !== 'memory-review' && task.intent !== 'stop' && task.intent !== 'pause' && claim(`q:${task.id}:${question.id}`)) alerts.push({ kind: 'tasks', text: question.question, question: true });
      }
      if (event.kind === 'input.handled') event.handling.consequences.forEach((item, ordinal) => {
        if (event.handling.deleted || event.handling.stopped) return;
        if ((item.kind !== 'reply' && item.kind !== 'clarify') || !claim(`m:${event.handling.commandId}:${ordinal}`)) return;
        const task = event.handling.taskReplies?.find(reply => reply.ordinal === ordinal);
        if (task && !claim(`t:${task.taskId}`)) return;
        alerts.push({ kind: task ? 'tasks' : 'messages', text: item.text });
      });
      ledger.unread = this.foreground() ? 0 : ledger.unread + alerts.length;
      return { ...state, alertLedger: { ...state.alertLedger, [host]: ledger } };
    });
    const state = this.local.read(); this.badge(state.alertLedger?.[host]?.unread ?? 0);
    for (const alert of alerts) this.deliver(alert, state.alertPreferences ?? defaultAlerts);
  }); }
  read(host: string) { return this.queue(async () => { await this.local.change(state => ({ ...state, alertLedger: Object.fromEntries(Object.entries(state.alertLedger ?? {}).map(([key, ledger]) => [key, key === host ? { ...ledger, unread: 0 } : ledger])) })); this.badge(0); }); }
}
