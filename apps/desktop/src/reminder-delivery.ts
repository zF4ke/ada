import type { ConversationClient } from './conversation.ts';
import type { LocalStateStore } from './local-state.ts';
import type { ScheduleOccurrence } from '../../../packages/protocol/src/schedules.ts';
import { defaultAlerts, type AlertPreferences } from '../../../packages/protocol/src/desktop-alerts.ts';
import type { NativeNoticeResult } from './native-notices.ts';

/** Claim new notifications independently of unread reminder pages, before Windows dispatch. */
export async function nextReminderNotifications(client: Pick<ConversationClient, 'scheduleHost' | 'reminderDeliveries'>, local: LocalStateStore): Promise<ScheduleOccurrence[]> {
  const host = client.scheduleHost(), after = local.read().reminderDeliveryCursors?.[host] ?? 0;
  const feed = await client.reminderDeliveries(after);
  if (host !== client.scheduleHost()) return [];
  let fresh: ScheduleOccurrence[] = [];
  if (feed.cursor > after) await local.change(state => {
    const current = state.reminderDeliveryCursors?.[host] ?? 0, seen = new Set(state.reminderNotices?.[host] ?? []);
    fresh = feed.items.filter(reminder => reminder.cursor > current && !seen.has(reminder.id));
    const staged = state.reminderDelivery?.[host] ?? [];
    return { ...state, reminderDeliveryCursors: { ...state.reminderDeliveryCursors, [host]: Math.max(current, feed.cursor) },
      reminderDelivery: { ...state.reminderDelivery, [host]: [...staged, ...fresh.map(occurrence => ({ occurrence, soundClaimed: false, native: 'pending' as const, attempts: 0, retryAt: 0 }))] } };
  });
  return host === client.scheduleHost() ? fresh : [];
}

/** Sound and native delivery have separate durable claims. Uncertain native attempts never replay. */
export class ReminderDelivery {
  private running?: Promise<void>;
  private nativeAttempts = new Map<string, number>();
  constructor(private client: Pick<ConversationClient, 'scheduleHost' | 'reminderDeliveries' | 'currentReminders'>, private local: LocalStateStore,
    private supported: () => boolean, private sound: (preferences: AlertPreferences) => void,
    private native: (occurrence: ScheduleOccurrence, failedAfterAdmission: (error: string) => Promise<void>) => Promise<NativeNoticeResult>, private clock = Date.now) {}
  poll() {
    if (!this.running) this.running = this.deliver().finally(() => { this.running = undefined; });
    return this.running;
  }
  private async deliver() {
    const host = this.client.scheduleHost();
    await nextReminderNotifications(this.client, this.local);
    if (host !== this.client.scheduleHost()) return;
    const queued = this.local.read().reminderDelivery?.[host] ?? [];
    if (!queued.length) return;
    const current = new Map<string, ScheduleOccurrence>();
    for (let offset = 0; offset < queued.length; offset += 100) {
      for (const item of await this.client.currentReminders(queued.slice(offset, offset + 100).map(item => item.occurrence.id))) current.set(item.id, item);
      if (host !== this.client.scheduleHost()) return;
    }
    const checked = new Set(queued.map(item => item.occurrence.id));
    if (queued.some(item => !current.has(item.occurrence.id) || current.get(item.occurrence.id)!.text !== item.occurrence.text))
      await this.local.change(state => ({ ...state, reminderDelivery: { ...state.reminderDelivery, [host]: (state.reminderDelivery?.[host] ?? []).flatMap(item => {
        if (!checked.has(item.occurrence.id)) return [item];
        const occurrence = current.get(item.occurrence.id); return occurrence ? [{ ...item, occurrence }] : [];
      }) } }));
    for (const saved of (this.local.read().reminderDelivery?.[host] ?? []).filter(item => !item.soundClaimed || item.native !== 'sending' && item.attempts < 3 && item.retryAt <= this.clock()).slice(0, 100)) {
      if (host !== this.client.scheduleHost()) return;
      const id = saved.occurrence.id;
      let play = false;
      if (!saved.soundClaimed) await this.local.change(state => ({ ...state, reminderDelivery: { ...state.reminderDelivery, [host]: (state.reminderDelivery?.[host] ?? []).map(item => {
        if (item.occurrence.id !== id || item.soundClaimed) return item;
        play = true; return { ...item, soundClaimed: true };
      }) } }));
      const preferences = this.local.read().alertPreferences ?? defaultAlerts;
      if (host !== this.client.scheduleHost()) return;
      if (play && !preferences.muted && preferences.volume > 0 && preferences.messageSound !== 'none') this.sound(preferences);
      if (saved.native === 'unsupported' && !this.supported() && preferences.messages) continue;
      let dispatch = false, attempt = 0;
      await this.local.change(state => ({ ...state, reminderDelivery: { ...state.reminderDelivery, [host]: (state.reminderDelivery?.[host] ?? []).flatMap(item => {
        if (item.occurrence.id !== id) return [item];
        if (!preferences.messages) return [];
        if (item.native === 'sending' || item.attempts >= 3 || item.retryAt > this.clock()) return [item];
        if (!this.supported()) return [{ ...item, native: 'unsupported' as const, error: 'Desktop notifications are unavailable.' }];
        dispatch = true; attempt = item.attempts + 1; return [{ ...item, native: 'sending' as const, attempts: attempt, error: undefined }];
      }) } }));
      if (!dispatch || host !== this.client.scheduleHost()) continue;
      const key = `${host}/${id}`; this.nativeAttempts.set(key, attempt);
      let lateFailure = false;
      let result: NativeNoticeResult;
      try { result = await this.native(saved.occurrence, error => {
        lateFailure = true;
        return this.recordLateFailure(host, saved.occurrence, attempt, error);
      }); }
      catch { result = { status: 'failed', error: 'Native notification dispatch failed.' }; }
      await this.local.change(state => ({ ...state, reminderDelivery: { ...state.reminderDelivery, [host]: (state.reminderDelivery?.[host] ?? []).flatMap(item => {
        if (item.occurrence.id !== id) return [item];
        if (result.status === 'sent') return lateFailure ? [item] : [];
        return [{ ...item, native: result.status === 'failed' ? 'failed' as const : 'sending' as const,
          retryAt: this.clock() + (item.attempts === 1 ? 2000 : 10000), error: result.error }];
      }) } }));
    }
  }
  private async recordLateFailure(host: string, occurrence: ScheduleOccurrence, attempt: number, error: string) {
    if (this.nativeAttempts.get(`${host}/${occurrence.id}`) !== attempt) return;
    await this.local.change(state => {
      const items = state.reminderDelivery?.[host] ?? [], existing = items.find(item => item.occurrence.id === occurrence.id);
      if (existing && (existing.attempts > attempt || existing.native === 'failed' && existing.attempts === attempt)) return state;
      const failed = { occurrence, soundClaimed: true, native: 'failed' as const, attempts: attempt,
        retryAt: this.clock() + (attempt === 1 ? 2000 : 10000), error: error.slice(0, 500) };
      return { ...state, reminderDelivery: { ...state.reminderDelivery, [host]: [...items.filter(item => item.occurrence.id !== occurrence.id), failed] } };
    });
  }
}
