import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChangeBase, ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';
import { buildIdentity } from '../build-identity.ts';

async function selected(directory: string, folder: string): Promise<ReleaseReference | null> {
  try { return JSON.parse(await readFile(join(directory, folder, 'active.json'), 'utf8')).current ?? null; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}

/** Read sealed source identity without loading or executing the selected code. */
export async function sourceManifest(directory: string, folder: string, reference: ReleaseReference) {
  if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reference.id) || !/^[a-f0-9]{64}$/.test(reference.hash)) throw new Error('Invalid source release identity.');
  const bytes = await readFile(join(directory, folder, reference.id, 'release.json'));
  if (createHash('sha256').update(bytes).digest('hex') !== reference.hash) throw new Error('The source release manifest changed.');
  const manifest = JSON.parse(bytes.toString('utf8')) as { id: string; proposalId: string; sourceCommit?: string; sourceHash?: string; base?: ChangeBase;
    build?: { sourceHash: string }; metadata?: { build: { sourceHash: string } } };
  // This is source identity, not the runtime verifier's complete file inventory.
  // Verify the original seal above, then carry only the identity callers need.
  const { id, proposalId, sourceCommit, sourceHash, base, build, metadata } = manifest;
  return { id, proposalId, sourceCommit, sourceHash, base, build, metadata };
}

export async function runningSource(directory: string) {
  const runtime = await selected(directory, 'runtime-releases'), engine = await selected(directory, 'engine-releases');
  const manifest = runtime ? await sourceManifest(directory, 'runtime-releases', runtime)
    : engine ? await sourceManifest(directory, 'engine-releases', engine) : undefined;
  const sourceHash = manifest ? manifest.metadata?.build.sourceHash ?? manifest.build?.sourceHash : buildIdentity.sourceHash;
  if (!sourceHash || !/^[a-f0-9]{64}$/.test(sourceHash)) throw new Error('The running source identity is unavailable.');
  return { base: { runtime, engine, sourceHash } satisfies ChangeBase, manifest };
}

export async function requireCurrentBase(directory: string, base?: ChangeBase) {
  const current = (await runningSource(directory)).base;
  const same = (a: ReleaseReference | null | undefined, b: ReleaseReference | null) => a === null && b === null || Boolean(a && b && a.id === b.id && a.hash === b.hash);
  if (!base || !same(base.runtime, current.runtime) || !same(base.engine, current.engine) || base.sourceHash !== current.sourceHash) {
    throw new Error('The change base has changed or was not recorded. Use rebase_self_change to carry this candidate onto the running source, resolve any conflicts, then evaluate and package the new candidate. Reading runtime_state and changing expected does not update a candidate.');
  }
}
