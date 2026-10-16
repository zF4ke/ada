import { stat } from 'node:fs/promises';
import type { DatabaseUsage } from '../../../../packages/protocol/src/devices.ts';

/** Read file lengths without scanning the database or changing its WAL state. */
export async function databaseUsage(path: string): Promise<DatabaseUsage | null> {
  try {
    const mainBytes = (await stat(path)).size;
    const optional = (suffix: string) => stat(path + suffix).then(value => value.size, error => {
      if (error.code === 'ENOENT') return 0;
      throw error;
    });
    const [walBytes, sharedMemoryBytes] = await Promise.all([optional('-wal'), optional('-shm')]);
    return { mainBytes, walBytes, sharedMemoryBytes, totalBytes: mainBytes + walBytes + sharedMemoryBytes };
  } catch { return null; }
}
