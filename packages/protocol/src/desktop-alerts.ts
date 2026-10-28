export type AlertSound = 'chime' | 'pulse' | 'none';
/** Playback tones. Reminders use their own louder, repeated tone. */
export type AlertTone = AlertSound | 'reminder';
export type AlertPreferences = { muted: boolean; volume: number; taskSound: AlertSound; messageSound: AlertSound; reminders: boolean };
export type AlertLedger = { cursor: number; claims: string[]; unread: number };
export const defaultAlerts: AlertPreferences = { muted: false, volume: 50, taskSound: 'chime', messageSound: 'pulse', reminders: true };
const sounds = ['chime', 'pulse', 'none'];
/** Accepts saved preferences from before reminder popups, when `messages` also controlled reminder banners. */
export function parseAlertPreferences(raw: unknown): AlertPreferences {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid sound settings.');
  const { tasks, messages, ...current } = raw as Partial<AlertPreferences> & { tasks?: unknown; messages?: unknown };
  if ([tasks, messages].some(value => value !== undefined && typeof value !== 'boolean')) throw new Error('Invalid sound settings.');
  const p = { ...current, reminders: current.reminders ?? messages ?? defaultAlerts.reminders } as AlertPreferences;
  if (Object.keys(p).some(key => !Object.hasOwn(defaultAlerts, key)) || typeof p.muted !== 'boolean' || typeof p.reminders !== 'boolean' || !Number.isFinite(p.volume) || p.volume < 0 || p.volume > 100 || !sounds.includes(p.taskSound) || !sounds.includes(p.messageSound)) throw new Error('Invalid sound settings.');
  return { muted: p.muted, volume: p.volume, taskSound: p.taskSound, messageSound: p.messageSound, reminders: p.reminders };
}
