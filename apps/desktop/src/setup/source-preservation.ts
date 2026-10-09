import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sourceManifest } from '../../../server/src/self-change/base.ts';
import { EngineState } from '../../../server/src/self-change/engine-state.ts';
import type { ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';

type SourceIntegration = { version: 1; buildCommit: string; supportedCommits: string[] };
class SourceCompatibilityError extends Error {}
const commit = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(value);
const rebuild = 'Merge or cherry-pick Ada\'s newly adopted source, validate the combined changes, and rebuild this installer. Your installed release and data were preserved.';
async function optionalJson(path: string): Promise<unknown | undefined> {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
}

/** Recheck sealed source identities after shutdown, before replacing the installed application. */
export async function requirePreservedSource(source: string, data: string): Promise<void> {
  const selected: { folder: string; reference: ReleaseReference }[] = [];
  try {
    for (const folder of ['runtime-releases', 'engine-releases']) {
      const selection = folder === 'engine-releases' ? await new EngineState(data).selection() : await optionalJson(join(data, folder, 'active.json'));
      if (selection === undefined || selection === null && folder === 'engine-releases') continue;
      if (!selection || typeof selection !== 'object' || Array.isArray(selection) || !Object.hasOwn(selection, 'current')) throw new SourceCompatibilityError('Invalid source selection.');
      const reference = (selection as { current: ReleaseReference | null }).current;
      if (reference !== null) selected.push({ folder, reference });
    }
    const raw = await optionalJson(join(source, 'resources', 'server', 'source-integration.json'));
    if (raw === undefined) {
      if (!selected.length) return;
      throw new SourceCompatibilityError('The installer has no source integration evidence.');
    }
    const manifest = raw as Partial<SourceIntegration> | null;
    if (!manifest || Array.isArray(manifest) || manifest.version !== 1 || !commit(manifest.buildCommit) || !Array.isArray(manifest.supportedCommits) ||
        !manifest.supportedCommits.length || manifest.supportedCommits.some(value => !commit(value)) ||
        new Set(manifest.supportedCommits).size !== manifest.supportedCommits.length || !manifest.supportedCommits.includes(manifest.buildCommit)) throw new SourceCompatibilityError('Invalid source integration evidence.');
    const runtime = await optionalJson(join(source, 'resources', 'server', 'runtime.json')) as { build?: { commit?: unknown } } | null | undefined;
    if (!runtime || !commit(runtime.build?.commit) || runtime.build.commit !== manifest.buildCommit) throw new SourceCompatibilityError('Installer source integration does not match its packaged build.');
    for (const { folder, reference } of selected) {
      const retained = await sourceManifest(data, folder, reference);
      if (retained.id !== reference.id || !commit(retained.sourceCommit) || !manifest.supportedCommits.includes(retained.sourceCommit)) {
        throw new SourceCompatibilityError(`The installer does not contain the currently adopted ${folder} source.`);
      }
    }
  } catch (error) {
    const detail = error instanceof SourceCompatibilityError ? error.message : 'The adopted source identity could not be verified.';
    throw new Error(`${detail} ${rebuild}`);
  }
}
