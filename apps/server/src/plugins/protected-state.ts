import { mkdir, rm, lstat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { readStoredFile, writeStoredFile } from '../../../../packages/security/src/files.ts';
import { canonical } from '../../../../packages/plugins/src/identity.ts';
import { renameWithRetry } from '../../../../packages/plugins/src/files.ts';

export async function readPluginData<T>(path: string): Promise<T | null> {
  try { const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8_500_000) throw new Error('Invalid retained plugin data file.'); return JSON.parse((await readStoredFile(path, 8_000_000)).toString()) as T; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}
export async function writePluginData(path: string, value: unknown) {
  const bytes = Buffer.from(canonical(value)); if (bytes.length > 8_000_000) throw new Error('Retained plugin data exceeds its limit.');
  await mkdir(dirname(path), { recursive: true }); const temporary = path + '.' + randomUUID() + '.next';
  try { await writeStoredFile(temporary, bytes); if (!(await readStoredFile(temporary, bytes.length)).equals(bytes)) throw new Error('Protected plugin data verification failed.'); await renameWithRetry(temporary, path); }
  finally { await rm(temporary, { force: true }); bytes.fill(0); }
}
