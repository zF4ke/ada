export type AlertSound = 'chime' | 'pulse' | 'none';
export type AlertPreferences = { muted: boolean; volume: number; tasks: boolean; messages: boolean; taskSound: AlertSound; messageSound: AlertSound };
export type AlertLedger = { cursor: number; claims: string[]; unread: number };
export const defaultAlerts: AlertPreferences = { muted: false, volume: 50, tasks: true, messages: true, taskSound: 'chime', messageSound: 'pulse' };
export function parseAlertPreferences(raw: unknown): AlertPreferences {
  const p = raw as AlertPreferences;
  if (!p || Object.keys(p).some(key => !Object.hasOwn(defaultAlerts, key)) || ['muted', 'tasks', 'messages'].some(key => typeof p[key as keyof AlertPreferences] !== 'boolean') || !Number.isFinite(p.volume) || p.volume < 0 || p.volume > 100 || !['chime', 'pulse', 'none'].includes(p.taskSound) || !['chime', 'pulse', 'none'].includes(p.messageSound)) throw new Error('Invalid sound settings.');
  return { ...p };
}
