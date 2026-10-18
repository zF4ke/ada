import { join } from 'node:path';
import type { ScreenWindow } from './screen-windows.ts';

/** The model selects Ada by name. Executable identity comes from its server installation. */
export function screenObservationRequest(directory: string, target: unknown = 'foreground', selection?: ScreenWindow, mode: unknown = 'passive') {
  if (mode !== 'passive' && mode !== 'interactive' && mode !== 'brief') throw new Error('Choose passive observation, brief interaction or interactive computer use.');
  if (target === 'foreground') return { action: 'observe', target, mode };
  if (target === 'window') {
    if (!selection) throw new Error('Choose a returned window using screen_windows first.');
    return { action: 'observe', target, selection, mode };
  }
  if (target !== 'ada') throw new Error('Choose the foreground window, Ada, or a returned window.');
  return { action: 'observe', target, mode, expectedExecutable: join(directory, 'app', 'Ada.exe') };
}
