import { join } from 'node:path';
import type { ScreenWindow } from './screen-windows.ts';

/** The model selects Ada by name. Executable identity comes from its server installation. */
export function screenObservationRequest(directory: string, target: unknown = 'foreground', selection?: ScreenWindow) {
  if (target === 'foreground') return { action: 'observe', target };
  if (target === 'window') {
    if (!selection) throw new Error('Choose a returned window using screen_windows first.');
    return { action: 'observe', target, selection };
  }
  if (target !== 'ada') throw new Error('Choose the foreground window, Ada, or a returned window.');
  return { action: 'observe', target, expectedExecutable: join(directory, 'app', 'Ada.exe') };
}
