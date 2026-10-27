import {inspectPluginPreservation,type PluginPreservationReview,type PreparedPluginInstall} from './plugin-preservation.ts';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sourceManifest } from '../../../server/src/self-change/base.ts';
import { EngineState } from '../../../server/src/self-change/engine-state.ts';
import type { ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';

type SourceIntegration = { version: 1; buildCommit: string; supportedCommits: string[] };
export type SourceUpdateReview = {
  plugins?:PluginPreservationReview;
  buildCommit: string | null;
  integrated: boolean;
  releases: { folder: string; reference: ReleaseReference; sourceCommit: string; integrated: boolean }[];
};
export type SourceUpdateChoice = { mode: 'preserve';prepared?:PreparedPluginInstall; reviewed?: SourceUpdateReview } | { mode: 'replace'; reviewed: SourceUpdateReview };
class SourceCompatibilityError extends Error {}
const commit = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(value);
const rebuild = 'Merge or cherry-pick Ada\'s newly adopted source, validate the combined changes, and rebuild this installer. Your installed release and data were preserved.';
async function optionalJson(path: string): Promise<unknown | undefined> {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
}

/** Inspect sealed identities without starting or stopping either installed component. */
export async function inspectSourceUpdate(source: string, data: string,prepared?:PreparedPluginInstall): Promise<SourceUpdateReview> {
  const plugins=await inspectPluginPreservation(source,data,prepared);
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
      if (!selected.length) return { buildCommit: null, integrated: !plugins?.namespaces.some(item=>!item.compatible), releases: [],...(plugins?{plugins}:{}) };
      throw new SourceCompatibilityError('The installer has no source integration evidence.');
    }
    const manifest = raw as Partial<SourceIntegration> | null;
    if (!manifest || Array.isArray(manifest) || manifest.version !== 1 || !commit(manifest.buildCommit) || !Array.isArray(manifest.supportedCommits) ||
        !manifest.supportedCommits.length || manifest.supportedCommits.some(value => !commit(value)) ||
        new Set(manifest.supportedCommits).size !== manifest.supportedCommits.length || !manifest.supportedCommits.includes(manifest.buildCommit)) throw new SourceCompatibilityError('Invalid source integration evidence.');
    const runtime = await optionalJson(join(source, 'resources', 'server', 'runtime.json')) as { build?: { commit?: unknown } } | null | undefined;
    if (!runtime || !commit(runtime.build?.commit) || runtime.build.commit !== manifest.buildCommit) throw new SourceCompatibilityError('Installer source integration does not match its packaged build.');
    const releases: SourceUpdateReview['releases'] = [];
    for (const { folder, reference } of selected) {
      const retained = await sourceManifest(data, folder, reference);
      if (retained.id !== reference.id || !commit(retained.sourceCommit)) throw new Error('Invalid retained source identity.');
      releases.push({ folder, reference, sourceCommit: retained.sourceCommit, integrated: manifest.supportedCommits.includes(retained.sourceCommit) });
    }
    return { buildCommit: manifest.buildCommit, integrated: releases.every(item => item.integrated)&&!plugins?.namespaces.some(item=>!item.compatible), releases,...(plugins?{plugins}:{}) };
  } catch (error) {
    const detail = error instanceof SourceCompatibilityError ? error.message : 'The adopted source identity could not be verified.';
    throw new Error(`${detail} ${rebuild}`);
  }
}

/** Repeat the review after shutdown. Replacement consent covers only those exact sealed releases. */
export async function requirePreservedSource(source: string, data: string, choice: SourceUpdateChoice = { mode: 'preserve' }): Promise<void> {
  const current = await inspectSourceUpdate(source, data,choice.mode==='preserve'?choice.prepared:undefined);
  if (choice.mode === 'preserve') {
    const hasUpdates = current.plugins?.namespaces.some(item => item.bundledUpdates?.length);
    if ((hasUpdates || choice.reviewed) && (!choice.reviewed || JSON.stringify(choice.reviewed) !== JSON.stringify(current))) {
      throw new Error('The reviewed bundled updates or source selection changed. Review Setup again before installing. Your working version was preserved.');
    }
  }
  if (choice.mode === 'replace') {
    if (!choice.reviewed || JSON.stringify(choice.reviewed) !== JSON.stringify(current)) {
      throw new Error('The installed source or installer changed. Review the update choices again before replacing your changes. Your installed release and data were preserved.');
    }
    return;
  }
  if (choice.mode !== 'preserve') throw new Error('Choose how to handle your installed source changes.');
  const missing = current.releases.find(item => !item.integrated);
  if (missing) throw new Error(`The installer does not contain the currently adopted ${missing.folder} source. ${rebuild}`);
}
