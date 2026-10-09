import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sourceManifest } from './base.ts';
import type { ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';

async function read(path: string): Promise<unknown> {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}
function references(value: unknown): ReleaseReference[] {
  if (!value || typeof value !== 'object') return [];
  const object = value as Record<string, unknown>;
  if (typeof object.id === 'string' && typeof object.hash === 'string') return [{ id: object.id, hash: object.hash }];
  return Object.values(object).flatMap(references);
}

/** Retain current, previous, recovery and in-progress handoff source provenance. */
export async function protectedChanges(directory: string): Promise<Set<string>> {
  const retained = new Set<string>(), refs: ReleaseReference[] = [];
  for (const folder of ['runtime-releases', 'engine-releases']) {
    for (const name of ['active.json', 'active.json.recovery', 'booting.json']) refs.push(...references(await read(join(directory, folder, name))));
    const handoffs = await readdir(join(directory, folder, 'handoffs')).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    for (const id of handoffs) {
      const state = await read(join(directory, folder, 'handoffs', id, 'state.json')) as { phase?: string } | undefined;
      if (state && !['committed', 'failed'].includes(state.phase ?? '')) refs.push(...references(state));
    }
  }
  for (const reference of refs) {
    let found = false;
    for (const folder of ['runtime-releases', 'engine-releases']) {
      try { const manifest = await sourceManifest(directory, folder, reference); retained.add(manifest.proposalId); found = true; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
    if (!found) throw new Error('Active release provenance could not be verified. Cleanup was skipped.');
  }
  return retained;
}
