import { readdir, lstat } from 'node:fs/promises';
import { join, basename } from 'node:path';
import type { PluginManifest, PluginSelection } from '../../../../packages/protocol/src/plugins.ts';
import type { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { digest, localId } from '../../../../packages/plugins/src/identity.ts';
import { withFileLock } from '../../../../packages/plugins/src/files.ts';
import { nextPluginState, stateSlotContract, validateStoredPluginState } from '../../../../packages/plugins/src/state-contract.ts';
import { readPluginData, writePluginData } from './protected-state.ts';

export type PluginStateNamespace = 'plugins' | 'desktop-plugins';
async function retainedSlot(path: string) {
  const exists = await lstat(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
  return { exists, value: exists ? await readPluginData<unknown>(path) : null };
}
export async function accessPluginState(root: string, manifest: PluginManifest, slot: string, write?: { expectedRevision: unknown; value: unknown; expectedStateRevision?: number; authorize: () => Promise<void> }, signal?: AbortSignal) {
  stateSlotContract(manifest, slot); const path = join(root, digest(manifest.id), slot + '.json');
  return withFileLock(path + '.lock', async () => {
    const saved = await retainedSlot(path);
    const prior = saved.exists ? validateStoredPluginState(manifest, slot, saved.value) : { revision: 0, value: null };
    if (!write) return prior;
    if (!Number.isSafeInteger(write.expectedRevision) || prior.revision !== write.expectedRevision || write.expectedStateRevision !== undefined && prior.revision !== write.expectedStateRevision) throw new Error('Plugin state changed. Refresh before saving.');
    const next = nextPluginState(manifest, slot, prior.revision, write.value);
    signal?.throwIfAborted(); await write.authorize(); await writePluginData(path, next); return next;
  }, signal);
}
/** Check retained values before importing replacement code. This never transforms or erases state. */
export async function requirePluginStateCompatibility(directory: string, namespace: PluginStateNamespace, manifest: PluginManifest) {
  const root = join(directory, namespace, 'state', digest(manifest.id));
  const stat = await lstat(root).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (!stat) return;
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Invalid retained plugin state directory.');
  const files = await readdir(root); if (files.length > 1024) throw new Error('Plugin state has too many retained slots.');
  for (const name of files.sort()) {
    if (!name.endsWith('.json')) continue;
    const slot = basename(name, '.json'); if (!localId(slot)) throw new Error('Invalid retained plugin state slot.');
    const path = join(root, name);
    await withFileLock(path + '.lock', async () => { const saved = await retainedSlot(path); if (saved.exists) validateStoredPluginState(manifest, slot, saved.value); });
  }
}
export async function requirePluginSelectionStateCompatibility(directory: string, namespace: PluginStateNamespace, store: PluginPackages, selection: PluginSelection[]) {
  for (const item of selection) if (item.enabled) await requirePluginStateCompatibility(directory, namespace, (await store.inspect(item.package)).manifest);
}
