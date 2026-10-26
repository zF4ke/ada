import type { DisplayPreferences } from '../../../packages/protocol/src/display.ts';

/** Scale both dimensions together, including when the available screen is smaller. */
export function displayWindowSize(preferences: DisplayPreferences, available: { width: number; height: number }, expanded = false) {
  const base = expanded ? { width: 1040, height: 900 } : { width: 680, height: 620 };
  const rail = 56 * preferences.interfaceScale / 100 + 12;
  const factor = Math.min(preferences.windowSize / 100, Math.max(1, available.width - rail - 32) / base.width, Math.max(1, available.height - 32) / base.height);
  return { width: Math.max(1, Math.round(base.width * factor)), height: Math.max(1, Math.round(base.height * factor)) };
}
