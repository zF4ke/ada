import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReleaseReference, RestoreVersion } from '../../../../packages/protocol/src/self-change.ts';
import { currentStorageSchema } from '../../../../packages/protocol/src/storage-schema.ts';
import { buildIdentity } from '../build-identity.ts';

export const equalRestoreReference = (a: ReleaseReference | null, b: ReleaseReference | null) => a === null && b === null || Boolean(a && b && a.id === b.id && a.hash === b.hash);

/** Only previously running releases are offered. Staged candidates are not rollback history. */
export async function restoreVersions(directory: string, folder: 'runtime-releases' | 'engine-releases', selection: { current: ReleaseReference | null; previous: ReleaseReference | null } | null, history: (ReleaseReference | null)[]): Promise<RestoreVersion[]> {
  if (!selection) return [];
  const references = new Map<string, ReleaseReference | null>();
  for (const reference of [selection.previous, ...history]) if (!equalRestoreReference(reference, selection.current)) references.set(reference?.id ?? 'installed', reference);
  const versions: RestoreVersion[] = [];
  for (const reference of references.values()) {
    const previous = equalRestoreReference(reference, selection.previous);
    if (reference && await lstat(join(directory, folder, reference.id, 'retired.json')).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) continue;
    try {
      if (reference && (!/^[a-f0-9-]{36}$/.test(reference.id) || !/^[a-f0-9]{64}$/.test(reference.hash))) continue;
      const path = reference ? join(directory, folder, reference.id, 'release.json') : join(directory, 'app/resources/server/runtime.json');
      const info = await lstat(path);
      if (!info.isFile() || info.isSymbolicLink() || info.size > 16_000_000) throw new Error('Release metadata unavailable.');
      const bytes = await readFile(path);
      if (reference && createHash('sha256').update(bytes).digest('hex') !== reference.hash) throw new Error('Release metadata changed.');
      const manifest = JSON.parse(bytes.toString('utf8')), metadata = manifest.metadata ?? manifest;
      if (reference && manifest.id !== reference.id) throw new Error('Release identity changed.');
      const version = metadata.build?.version;
      if (typeof version !== 'string') throw new Error('Release version unavailable.');
      const available = previous || metadata.schema === currentStorageSchema;
      versions.push({ reference, version, createdAt: manifest.createdAt, previous, available, ...(!available ? { reason: 'Older builds requiring a separate storage migration cannot be selected.' } : {}) });
    } catch {
      if (!reference) versions.push({ reference, version: buildIdentity.version, previous, available: false, reason: 'The installed package could not be inspected.' });
      else versions.push({ reference, version: 'Unavailable build', previous, available: false, reason: 'Its retained files or version metadata are unavailable.' });
    }
  }
  return versions.sort((a, b) => Number(b.previous) - Number(a.previous) || (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}
