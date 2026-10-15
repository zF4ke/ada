import { join } from 'node:path';

/** The model selects Ada by name. Executable identity comes from its server installation. */
export function screenObservationRequest(directory: string, target: unknown = 'foreground') {
  if (target === 'foreground') return { action: 'observe', target };
  if (target !== 'ada') throw new Error('Choose the foreground window or Ada.');
  return { action: 'observe', target, expectedExecutable: join(directory, 'app', 'Ada.exe') };
}
