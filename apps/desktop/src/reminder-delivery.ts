import type { ConversationClient } from './conversation.ts';
import type { LocalStateStore } from './local-state.ts';
import type { ScheduleOccurrence } from '../../../packages/protocol/src/schedules.ts';

/** Claim new notifications independently of unread reminder pages, before Windows dispatch. */
export async function nextReminderNotifications(client: Pick<ConversationClient, 'scheduleHost' | 'reminderDeliveries'>, local: LocalStateStore): Promise<ScheduleOccurrence[]> {
  const host = client.scheduleHost(), after = local.read().reminderDeliveryCursors?.[host] ?? 0;
  const feed = await client.reminderDeliveries(after);
  if (host !== client.scheduleHost()) return [];
  let fresh: ScheduleOccurrence[] = [];
  if (feed.cursor > after) await local.change(state => {
    const current = state.reminderDeliveryCursors?.[host] ?? 0, seen = new Set(state.reminderNotices?.[host] ?? []);
    fresh = feed.items.filter(reminder => reminder.cursor > current && !seen.has(reminder.id));
    return { ...state, reminderDeliveryCursors: { ...state.reminderDeliveryCursors, [host]: Math.max(current, feed.cursor) } };
  });
  return host === client.scheduleHost() ? fresh : [];
}
