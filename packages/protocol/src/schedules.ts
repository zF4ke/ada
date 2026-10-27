import { CommandError } from './index.ts';

export type ScheduleSpec = {
  kind: 'reminder' | 'task';
  text: string;
  localTime: string;
  timeZone: string;
  recurrence?: { frequency: 'daily' | 'weekly' | 'monthly'; interval: number };
};
export type Schedule = ScheduleSpec & {
  id: string; revision: number; sourceCommandId: string; model: string;
  status: 'active' | 'paused' | 'cancelled' | 'completed';
  nextDueAt: string | null; createdAt: string; updatedAt: string;
};
export type ScheduleOccurrence = {
  id: string; scheduleId: string; dueAt: string; firedAt: string; text: string;
  kind: 'reminder' | 'task'; taskId: string | null; acknowledgedAt: string | null;
};
export type ReminderPage = { items: ScheduleOccurrence[]; nextCursor: number | null; order?: 'recent' };
export type ReminderDeliveryPage = { items: (ScheduleOccurrence & { cursor: number })[]; cursor: number };
export type ReminderNotice = { occurrence: ScheduleOccurrence; soundClaimed: boolean; native: 'pending' | 'sending' | 'failed' | 'unsupported'; attempts: number; retryAt: number; error?: string };
export type SchedulePage = { items: Schedule[]; nextCursor: number | null; reminders: ScheduleOccurrence[]; nextReminderCursor: number | null };
export type ScheduleControl = { id: string; revision: number; action: 'pause' | 'resume' | 'cancel' | 'edit'; spec?: ScheduleSpec };

export function parseScheduleSpec(raw: unknown): ScheduleSpec {
  const fail = (): never => { throw new CommandError('invalid_input', 'Provide an explicit reminder or future task, a local date and time, and an IANA time zone.'); };
  if (!raw || typeof raw !== 'object') return fail();
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).some(key => !['kind', 'text', 'localTime', 'timeZone', 'recurrence'].includes(key)) ||
      !['reminder', 'task'].includes(String(value.kind)) || typeof value.text !== 'string' || !value.text.trim() || value.text.length > 64000 ||
      typeof value.localTime !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value.localTime) ||
      typeof value.timeZone !== 'string' || value.timeZone.length > 100) return fail();
  try { new Intl.DateTimeFormat('en', { timeZone: value.timeZone }).format(); } catch { return fail(); }
  const date = new Date(`${value.localTime}Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 19) !== value.localTime) return fail();
  if (value.recurrence !== undefined) {
    const rule = value.recurrence as Record<string, unknown>;
    if (!rule || typeof rule !== 'object' || Object.keys(rule).some(key => !['frequency', 'interval'].includes(key)) ||
        !['daily', 'weekly', 'monthly'].includes(String(rule.frequency)) || !Number.isSafeInteger(rule.interval) || Number(rule.interval) < 1) return fail();
  }
  return structuredClone(value) as ScheduleSpec;
}
