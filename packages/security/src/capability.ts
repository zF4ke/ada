import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';

export function protectedStorageRequired(directory: string) {
  if (existsSync(join(directory, 'data-key.json.dpapi'))) return true;
  const path = join(directory, 'data-protection.json');
  if (!existsSync(path)) return false;
  let value: { version?: number; phase?: string };
  try { value = JSON.parse(readFileSync(path, 'utf8')); } catch { throw new Error('The data protection state is invalid. Existing data was preserved.'); }
  if (value.version !== 1 || !['pending', 'migrating', 'encrypted'].includes(value.phase ?? '')) throw new Error('The data protection state is invalid. Existing data was preserved.');
  return value.phase !== 'pending';
}

export function requireStorageProtection(directory: string, metadata: { storageProtection?: unknown } | null | undefined) {
  if (protectedStorageRequired(directory) && metadata?.storageProtection !== 1) throw new Error('This Ada version cannot open encrypted storage. Use an update with data protection support. Existing data was preserved.');
}
export async function requireStorageProtectionFile(directory: string, path: string) {
  if (!protectedStorageRequired(directory)) return;
  let metadata: { storageProtection?: unknown };
  try { metadata = JSON.parse(await readFile(path, 'utf8')); } catch { throw new Error('This Ada installation has no verified encrypted-storage capability. Existing data was preserved.'); }
  requireStorageProtection(directory, metadata);
}
