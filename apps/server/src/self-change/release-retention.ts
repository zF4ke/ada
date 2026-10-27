import { createHash } from 'node:crypto';
import { lstat, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';
import { EngineState } from './engine-state.ts';
import { RuntimeReleases } from './releases.ts';
import { installJournals } from '../../../desktop/src/setup/install-recovery.ts';
import { coordinatorPresent } from './engine-handoff.ts';
import { withReleaseLock } from './release-lock.ts';

export const releaseRetentionPolicy = { healthyMs: 60_000, intervalMs: 120_000 } as const;
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Folder = 'runtime-releases' | 'engine-releases';
type Result = { retired: { folder: Folder; id: string }[]; skipped: boolean; reason?: string };
const references = (value: unknown): ReleaseReference[] => {
  if (!value || typeof value !== 'object') return [];
  const entry = value as Record<string, unknown>;
  if (typeof entry.id === 'string' && uuid.test(entry.id) && typeof entry.hash === 'string' && /^[a-f0-9]{64}$/.test(entry.hash)) return [{ id: entry.id, hash: entry.hash }];
  return Object.values(entry).flatMap(references);
};
async function optional(path: string) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
}

/** Remove settled executable payloads, keeping the sealed source identity and audit history. */
export class ReleaseRetention {
  private nextAt: number;
  constructor(private readonly directory: string, private readonly now = () => Date.now()) { this.nextAt = now() + releaseRetentionPolicy.healthyMs; }
  async run(): Promise<Result> {
    if (this.now() < this.nextAt) return { retired: [], skipped: true };
    this.nextAt = this.now() + releaseRetentionPolicy.intervalMs;
    return withReleaseLock(this.directory, () => this.clean(), 0);
  }
  async preview(): Promise<Result> { return withReleaseLock(this.directory, () => this.clean(false), 0); }
  private async clean(remove = true): Promise<Result> {
    if (await coordinatorPresent(this.directory, 'handoff') || (await installJournals(this.directory)).some(journal => !['confirmed', 'restored'].includes(journal.phase))) return { retired: [], skipped: true, reason: 'An installation or engine handoff is unfinished.' };
    const releases = new RuntimeReleases(this.directory), engines = new EngineState(this.directory);
    const runtime = await releases.selection(), engine = await engines.selection();
    const switches = await releases.switches(), requests = await engines.requests(), handoffs = await engines.handoffs();
    if (switches.some(item => !item.result) || handoffs.some(item => !['committed', 'failed'].includes(item.phase)) ||
        (await Promise.all(requests.filter(request => !handoffs.some(item => item.request.id === request.id)).map(request => engines.read(engines.path(request.id, 'rejected.json'))))).some(value => !value)) return { retired: [], skipped: true, reason: 'A code-version request is unfinished.' };
    for (const selection of [runtime, engine]) if (selection && (!Number.isFinite(Date.parse(selection.adoptedAt)) || this.now() - Date.parse(selection.adoptedAt) < releaseRetentionPolicy.healthyMs)) return { retired: [], skipped: true };
    // Once healthy, recovery of a torn selection uses this same current/fallback pair.
    if (engine && remove) await engines.write(join(engines.root, 'active.json.recovery'), { value: engine, hash: digest(engine) });
    const protectedRefs = [...references(runtime), ...references(engine)];
    for (const folder of ['runtime-releases', 'engine-releases'] as const) {
      protectedRefs.push(...references(folder === 'engine-releases' && engine ? engine : await optional(join(this.directory, folder, 'active.json.recovery'))));
      protectedRefs.push(...references(await optional(join(this.directory, folder, 'booting.json'))));
    }
    for (const name of ['desktop-status.json', 'manager-status.json']) {
      const status = await engines.read<{ pid?: number; reference?: ReleaseReference | null }>(join(engines.root, name));
      if (Number.isInteger(status?.pid)) { try { process.kill(status!.pid!, 0); protectedRefs.push(...references(status)); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; } }
    }
    const histories: [Folder, ReleaseReference[]][] = [
      ['runtime-releases', switches.flatMap(item => item.result ? references(item.request) : [])],
      ['engine-releases', handoffs.flatMap(item => references(item.request))],
    ];
    // Unrequested packages can still be awaiting review. Preserve their evaluated bases too.
    for (const [folder, history] of histories) {
      const root = resolve(this.directory, folder);
      const names = await readdir(root).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
      for (const id of names.filter(name => uuid.test(name) && !history.some(reference => reference.id === name))) {
        const path = join(root, id), info = await lstat(path);
        if (!info.isDirectory() || info.isSymbolicLink() || resolve(await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Linked candidate release.');
        const manifest = await optional(join(path, 'release.json'));
        if (manifest && !await optional(join(path, 'retired.json'))) protectedRefs.push(...references(manifest));
      }
    }
    const retired: Result['retired'] = [];
    for (const [folder, history] of histories) {
      const root = resolve(this.directory, folder), entry = await lstat(root).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (!entry) continue;
      if (!entry.isDirectory() || entry.isSymbolicLink() || resolve(await realpath(root)).toLowerCase() !== root.toLowerCase()) throw new Error('Linked code-release root.');
      for (const reference of new Map(history.map(item => [item.id, item])).values()) {
        if (protectedRefs.some(item => item.id === reference.id)) continue;
        const path = join(root, reference.id), info = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
        if (!info) continue;
        if (!info.isDirectory() || info.isSymbolicLink() || resolve(await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Linked code-release payload.');
        const metadata = await lstat(join(path, 'release.json'));
        if (!metadata.isFile() || metadata.isSymbolicLink()) throw new Error('Linked code-release metadata.');
        const bytes = await readFile(join(path, 'release.json'));
        if (createHash('sha256').update(bytes).digest('hex') !== reference.hash) throw new Error('Code-release identity changed before retirement.');
        const manifest = JSON.parse(bytes.toString('utf8'));
        if (manifest.id !== reference.id) throw new Error('Code-release path identity changed.');
        const marker = join(path, 'retired.json');
        const prior = await optional(marker);
        if (prior && (prior.reference?.id !== reference.id || prior.reference?.hash !== reference.hash)) throw new Error('Code-release retirement identity changed.');
        const names = (await readdir(path)).filter(name => !['release.json', 'retired.json'].includes(name));
        if (!names.length && prior) continue;
        if (!remove) { retired.push({ folder, id: reference.id }); continue; }
        if (!prior) await writeFile(marker, JSON.stringify({ version: 1, reference, retiredAt: new Date(this.now()).toISOString() }), { flag: 'wx' });
        // Native rm unlinks descendant junctions rather than following them.
        for (const name of names) await rm(join(path, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
        retired.push({ folder, id: reference.id });
      }
    }
    if (remove) await writeFile(join(this.directory, 'release-retention.json'), JSON.stringify({ checkedAt: new Date(this.now()).toISOString(), retired }));
    return { retired, skipped: false };
  }
}
