import { verifyComposition } from './plugin-composition.ts';
import type { BuildComposition, PluginRef } from '../../../../packages/protocol/src/plugins.ts';
import { canonical } from '../../../../packages/plugins/src/identity.ts';
import { createHash, randomUUID } from 'node:crypto';
import { withReleaseLock } from './release-lock.ts';
import { restoreVersions } from './restore-versions.ts';
import { copyFile, link, lstat, mkdir, open, readFile, readdir, realpath, rename, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { BuildIdentity } from '../../../../packages/protocol/src/recovery.ts';
import { ChangeCandidates } from './candidates.ts';
import type { ChangeBase, ChangeCommitMessage, ReleaseReference, RuntimeSelection, RuntimeSwitch } from '../../../../packages/protocol/src/self-change.ts';
import { requireCurrentBase } from './base.ts';
import { refreshSourcePackage } from './source-package.ts';
import { WindowsProcess } from '../work/process.ts';
export type { ReleaseReference, RuntimeSelection, RuntimeSwitch } from '../../../../packages/protocol/src/self-change.ts';

export type RuntimeMetadata = { pluginSelection?:import('../../../../packages/protocol/src/self-change.ts').CompositionSelectionSeal;composition?:BuildComposition;availableCompiledRefs?:PluginRef[];protocol: 1; schema: number; storageProtection?: 1; build: BuildIdentity; desktop?: { electron: string; sourceHash: string; storageProtection?: 1 } };
export type RuntimeRelease = { version: 1; id: string; proposalId: string; evaluationId: string; createdAt: string; sourceHash: string;
  sourceCommit?: string; base?: ChangeBase;composition?:BuildComposition;pluginSelection?:import('../../../../packages/protocol/src/self-change.ts').CompositionSelectionSeal;
  metadata: RuntimeMetadata; files: { path: string; hash: string; bytes: number }[] };
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
async function fingerprint(path: string, signal: AbortSignal) {
  const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Runtime releases require regular files.');
  const file = await open(path, 'r'), hash = createHash('sha256'), buffer = Buffer.alloc(64 * 1024); let bytes = 0;
  try {
    const before = await file.stat();
    for (;;) { signal.throwIfAborted(); const part = await file.read(buffer, 0, buffer.length, bytes); if (!part.bytesRead) break; hash.update(buffer.subarray(0, part.bytesRead)); bytes += part.bytesRead; }
    const after = await file.stat();
    if (before.size !== bytes || after.size !== bytes || before.mtimeMs !== after.mtimeMs) throw new Error('Runtime files changed during verification.');
    return { bytes, hash: hash.digest('hex') };
  } finally { await file.close(); }
}
async function write(path: string, value: unknown) {
  const file = await open(path, 'wx'); try { await file.writeFile(JSON.stringify(value)); await file.sync(); } finally { await file.close(); }
}
async function publish(path: string, value: unknown) {
  const temporary = `${path}.${randomUUID()}.tmp`; await write(temporary, value);
  try { await link(temporary, path); } finally { await unlink(temporary); }
}

/** Version selection changes code only. It never replaces the live database. */
export class RuntimeReleases {
  private readonly root: string;
  constructor(private readonly directory: string) { this.root = resolve(directory, 'runtime-releases'); }
  private path(id: string) { if (!uuid.test(id)) throw new Error('Invalid runtime release.'); return join(this.root, id); }
  async stage(proposalId: string, releaseId: string, packagePath: string, signal: AbortSignal, authorize: () => Promise<boolean>, commitMessage?: ChangeCommitMessage | null) {
    const candidates = new ChangeCandidates(this.directory), qualified = await candidates.qualify(proposalId, signal, authorize, commitMessage);
    await requireCurrentBase(this.directory, qualified.proposal.base, qualified.proposal.id);
    const candidateRoot = await realpath(join(qualified.proposal.workspace, 'candidate')), source = await realpath(resolve(candidateRoot, packagePath));
    const within = relative(candidateRoot, source);
    if (!within || within.startsWith('..') || isAbsolute(within)) throw new Error('Stage a packaged server from inside the evaluated candidate.');
    const metadata = JSON.parse(await readFile(join(source, 'runtime.json'), 'utf8')) as RuntimeMetadata;
    delete metadata.desktop;
    if(metadata.composition)verifyComposition(metadata.composition);
    if (![undefined, 1].includes(metadata.storageProtection)) throw new Error('Unsupported runtime data protection capability.');
    if (metadata.protocol !== 1 || !Number.isSafeInteger(metadata.schema) || metadata.build?.sourceHash !== qualified.buildSourceHash || metadata.build.node !== process.version) throw new Error('Build the evaluated source with the current Node runtime before staging it.');
    if (metadata.build.commit !== qualified.sourceCommit) {
      throw new Error(`Qualification committed the evaluated source as ${qualified.sourceCommit}, but the server package was built at another commit. Run the candidate's build and package commands again, then retry stage_self_change with this same proposal. Keep the saved evaluator and evaluations; do not change package metadata by hand.`);
    }
    await accessEntry(source);
    if (!await authorize()) throw new Error('Stopped before staging the release.'); signal.throwIfAborted();
    const destination = this.path(releaseId), staging = `${destination}.${randomUUID()}.staging`;
    const sourcePackage = join(source, '..', 'development', 'source');
    const hasSource = await refreshSourcePackage(this.directory, candidateRoot, qualified.sourceCommit, sourcePackage, new WindowsProcess(), signal, authorize,qualified.proposal.baselineCommit);
    await mkdir(this.root, { recursive: true }); await mkdir(staging);
    const files: RuntimeRelease['files'] = [];
    const copy = async (folder = '', sourceRoot = source, destinationPrefix = '') => {
      for (const name of (await readdir(join(sourceRoot, folder))).sort()) {
        signal.throwIfAborted(); const localPath = join(folder, name), path = join(destinationPrefix, localPath), stat = await lstat(join(sourceRoot, localPath));
        if (stat.isSymbolicLink()) throw new Error('Runtime releases cannot contain links.');
        if (stat.isDirectory()) { await mkdir(join(staging, path)); await copy(localPath, sourceRoot, destinationPrefix); }
        else {
          const before = await fingerprint(join(sourceRoot, localPath), signal); await copyFile(join(sourceRoot, localPath), join(staging, path));
          const after = await fingerprint(join(staging, path), signal);
          if (before.hash !== after.hash || before.bytes !== after.bytes) throw new Error('A packaged file changed while staging.');
          files.push({ path: path.replaceAll('\\', '/'), ...after });
        }
      }
    };
    await copy();
    if (hasSource) {
      await mkdir(join(staging, 'development')); await mkdir(join(staging, 'development', 'source'));
      await copy('', sourcePackage, 'development/source');
    }
    const desktop = join(source, '..', 'app');
    let desktopMetadata: { protocol: number; electron: string; storageProtection?: 1; build: BuildIdentity;composition?:BuildComposition;availableCompiledRefs?:PluginRef[];pluginSelection?:RuntimeMetadata['pluginSelection'] } | undefined;
    try { desktopMetadata = JSON.parse(await readFile(join(desktop, 'desktop.json'), 'utf8')); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    if (desktopMetadata) {
      if(canonical(desktopMetadata.composition??null)!==canonical(metadata.composition??null)||canonical(desktopMetadata.availableCompiledRefs??[])!==canonical(metadata.availableCompiledRefs??[])||canonical(desktopMetadata.pluginSelection??null)!==canonical(metadata.pluginSelection??null))throw new Error('Desktop and server plugin composition, generation or compiled references differ.');
      if (![undefined, 1].includes(desktopMetadata.storageProtection) || desktopMetadata.storageProtection !== metadata.storageProtection) throw new Error('Package server and desktop components with matching data protection support.');
      const desktopRoot = await realpath(desktop), inside = relative(candidateRoot, desktopRoot);
      if (!inside || inside.startsWith('..') || isAbsolute(inside) || desktopMetadata.protocol !== 1 || desktopMetadata.build.sourceHash !== qualified.buildSourceHash || !/^\d+\.\d+\.\d+$/.test(desktopMetadata.electron)) throw new Error('The desktop must be built from the same evaluated candidate.');
      if (desktopMetadata.build.commit !== qualified.sourceCommit) {
        throw new Error(`The desktop package was built before qualified commit ${qualified.sourceCommit}. Build and package both components again, then retry stage_self_change with this same proposal. Do not change package metadata by hand.`);
      }
      if (!(await lstat(join(desktopRoot, 'desktop-entry.cjs'))).isFile()) throw new Error('The desktop package has no entry.');
      await mkdir(join(staging, 'desktop')); await copy('', desktopRoot, 'desktop');
      const pluginHost=join(source,'..','plugin-host');
      if(await lstat(pluginHost).catch(error=>{if(error.code==='ENOENT')return null;throw error;})){
        const hostRoot=await realpath(pluginHost),hostInside=relative(candidateRoot,hostRoot);
        if((await lstat(pluginHost)).isSymbolicLink()||!hostInside||hostInside.startsWith('..')||isAbsolute(hostInside))throw new Error('The client plugin host must be inside the evaluated package.');
        const hostMetadata=JSON.parse(await readFile(join(pluginHost,'runtime.json'),'utf8')) as RuntimeMetadata;
        if(hostMetadata.build.sourceHash!==metadata.build.sourceHash||canonical(hostMetadata.composition??null)!==canonical(metadata.composition??null)||canonical(hostMetadata.pluginSelection??null)!==canonical(metadata.pluginSelection??null))throw new Error('The companion client plugin host differs from the evaluated runtime.');
        await mkdir(join(staging,'plugin-host'));await copy('',hostRoot,'plugin-host');
      }else if(metadata.composition)throw new Error('The evaluated desktop has no companion client plugin host.');
      metadata.desktop = { electron: desktopMetadata.electron, sourceHash: desktopMetadata.build.sourceHash, ...(desktopMetadata.storageProtection === 1 ? { storageProtection: 1 } : {}) };
    }
    const current = await candidates.qualify(proposalId, signal, authorize);
    if (current.evaluation.id !== qualified.evaluation.id) throw new Error('The candidate evaluation changed while staging.');
    await requireCurrentBase(this.directory, qualified.proposal.base, qualified.proposal.id);
    const release: RuntimeRelease = { version: 1, id: releaseId, proposalId, evaluationId: qualified.evaluation.id, createdAt: new Date().toISOString(), sourceHash: qualified.evaluation.sourceHash,
      sourceCommit: qualified.sourceCommit, base: qualified.proposal.base, ...(metadata.composition?{composition:metadata.composition}:{}),...(metadata.pluginSelection?{pluginSelection:metadata.pluginSelection}:{}), metadata, files };
    await write(join(staging, 'release.json'), release); signal.throwIfAborted(); await rename(staging, destination);
    return { id: releaseId, hash: digest(JSON.stringify(release)), metadata };
  }
  async verify(reference: ReleaseReference, signal = new AbortController().signal) {
    const root = this.path(reference.id), bytes = await readFile(join(root, 'release.json'));
    if (digest(bytes) !== reference.hash) throw new Error('The runtime release manifest changed.');
    const release = JSON.parse(bytes.toString('utf8')) as RuntimeRelease;
    if (![undefined, 1].includes(release.metadata?.storageProtection) || ![undefined, 1].includes(release.metadata?.desktop?.storageProtection)) throw new Error('Unsupported runtime data protection capability.');
    if (release.version !== 1 || release.id !== reference.id || !Array.isArray(release.files) || new Set(release.files.map(file => file.path)).size !== release.files.length) throw new Error('Invalid runtime release manifest.');
    const inventory: string[] = [];
    const walk = async (folder = '') => {
      const stat = await lstat(join(root, folder)); if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Runtime directories cannot be links.');
      for (const name of await readdir(join(root, folder))) {
        const path = join(folder, name), stat = await lstat(join(root, path));
        if (stat.isSymbolicLink()) throw new Error('Runtime releases cannot contain links.');
        if (stat.isDirectory()) await walk(path); else inventory.push(path.replaceAll('\\', '/'));
      }
    };
    await walk();
    if (inventory.length !== release.files.length + 1 || inventory.some(path => path !== 'release.json' && !release.files.some(file => file.path === path))) throw new Error('Runtime files differ from the sealed release.');
    for (const file of release.files) {
      const path = resolve(root, file.path), within = relative(root, path);
      if (!within || within.startsWith('..') || isAbsolute(within)) throw new Error('Invalid runtime file path.');
      const actual = await fingerprint(path, signal);
      if (actual.hash !== file.hash || actual.bytes !== file.bytes) throw new Error(`Runtime file changed: ${file.path}`);
    }
    if(release.composition)verifyComposition(release.composition);
    await accessEntry(root); return { root, release };
  }
  async selection(): Promise<RuntimeSelection | null> {
    try { return JSON.parse(await readFile(join(this.root, 'active.json'), 'utf8')) as RuntimeSelection; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
  }
  async restoreVersions() {
    const history = (await this.switches()).filter(item => item.result?.status === 'adopted').flatMap(item => [item.request.expected, item.request.target]);
    return restoreVersions(this.directory, 'runtime-releases', await this.selection(), history);
  }
  async desktopStatus(): Promise<import('../../../../packages/protocol/src/self-change.ts').RuntimeRecoveryState['desktop']> {
    try {
      const value = JSON.parse(await readFile(join(this.directory, 'desktop', 'runtime-status.json'), 'utf8'));
      return { reference: value.reference, observedAt: value.observedAt, ...(value.error ? { error: value.error } : {}) };
    } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined; throw error; }
  }
  async select(reference: ReleaseReference | null, expected: ReleaseReference | null, checkpointId: string, recoveryReason?: string) {
    return withReleaseLock(this.directory, async () => {
      const prior = await this.selection();
      if (!sameRelease(prior?.current ?? null, expected)) throw new Error('The active runtime changed. Review it before switching.');
      if (reference) await this.verify(reference);
      const selection: RuntimeSelection = { version: 1, current: reference, previous: prior?.current ?? null, provisional: Boolean(reference), checkpointId, adoptedAt: new Date().toISOString(), ...(recoveryReason ? { recoveryReason } : {}) };
      const temporary = join(this.root, `active-${randomUUID()}.tmp`); await write(temporary, selection); await rename(temporary, join(this.root, 'active.json'));
      return selection;

    });
  }
  async request(request: RuntimeSwitch): Promise<{ requested: boolean; id: string; deployed: boolean }> { return withReleaseLock(this.directory, () => this.publishRequest(request)); }
  private async publishRequest(request: RuntimeSwitch): Promise<{ requested: boolean; id: string; deployed: boolean }> {
    if(request.mode==='adopt'&&request.target){const target=await this.verify(request.target);const plan=target.release.pluginSelection;if(plan){if(plan.namespace!=='plugins')throw new Error('A desktop-only composition cannot replace a server runtime.');const expected={pendingId:plan.pendingId,expectedGeneration:plan.expectedGeneration,desired:plan.desired,buildCompositionDigest:target.release.composition!.digest};if(request.pluginComposition&&canonical(request.pluginComposition)!==canonical(expected))throw new Error('The request differs from the artifact generation seal.');request={...request,pluginComposition:expected};}}
    if (!uuid.test(request.id) || request.taskId !== null && !uuid.test(request.taskId) || !request.reason.trim() || !['adopt', 'restore'].includes(request.mode)) throw new Error('Invalid runtime switch request.');
    const folder = join(this.root, 'switches'); await mkdir(folder, { recursive: true });
    try {
      const existing = JSON.parse(await readFile(join(folder, `${request.id}.json`), 'utf8')) as RuntimeSwitch;
      if (existing.taskId !== request.taskId || existing.mode !== request.mode || !sameRelease(existing.target, request.target) || !sameRelease(existing.expected, request.expected) || existing.reason !== request.reason || canonical(existing.pluginComposition??null)!==canonical(request.pluginComposition??null)) throw new Error('That switch identity already refers to another request.');
      return { requested: true, id: request.id, deployed: false };
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const selection = await this.selection();
    if (!sameRelease(selection?.current ?? null, request.expected)) throw new Error('The active runtime changed. Read it again before requesting a switch.');
    if (sameRelease(request.target, request.expected)) throw new Error('That runtime is already active.');
    if (request.mode === 'restore' && (!selection || !sameRelease(request.target, selection.previous) && !(await this.restoreVersions()).some(version => version.available && sameRelease(version.reference, request.target)))) throw new Error('Choose an available previously running runtime for restoration.');
    if (request.mode === 'adopt' && !request.target) throw new Error('Choose a staged release.');
    if (request.target) {
      const target = await this.verify(request.target);
      if (request.mode === 'adopt') await requireCurrentBase(this.directory, target.release.base, target.release.proposalId);
    }
    try { await publish(join(folder, `${request.id}.json`), request); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; return this.publishRequest(request); }
    return { requested: true, id: request.id, deployed: false };
  }
  async switches() {
    const folder = join(this.root, 'switches');
    let names: string[]; try { names = await readdir(folder); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const entries = [];
    for (const name of names.filter(name => /^[a-f0-9-]+\.json$/.test(name))) {
      const request = JSON.parse(await readFile(join(folder, name), 'utf8')) as RuntimeSwitch;
      if (!uuid.test(request.id) || name !== `${request.id}.json`) throw new Error('Invalid retained runtime switch.');
      const result = names.includes(`${request.id}.result.json`) ? JSON.parse(await readFile(join(folder, `${request.id}.result.json`), 'utf8')) : null;
      entries.push({ request, result });
    }
    return entries.sort((a, b) => a.request.createdAt.localeCompare(b.request.createdAt));
  }
  async settled(id: string, result: { status: 'adopted' | 'failed' | 'rejected'; checkpointId?: string; error?: string }) {
    if (!uuid.test(id)) throw new Error('Invalid runtime switch identity.');
    await publish(join(this.root, 'switches', `${id}.result.json`), { ...result, recordedAt: new Date().toISOString() });
  }
  async beginBoot(reference: ReleaseReference) {
    const path = join(this.root, 'booting.json'); let previous: ReleaseReference | null = null;
    try { previous = JSON.parse(await readFile(path, 'utf8')).reference; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    const temporary = join(this.root, `boot-${randomUUID()}.tmp`); await write(temporary, { reference, startedAt: new Date().toISOString() }); await rename(temporary, path);
    return previous;
  }
  async finishBoot() { await unlink(join(this.root, 'booting.json')).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
export function sameRelease(a: ReleaseReference | null, b: ReleaseReference | null) { return a === null || b === null ? a === b : a.id === b.id && a.hash === b.hash; }
async function accessEntry(root: string) {
  if (!(await lstat(join(root, 'runtime-entry.cjs'))).isFile()) throw new Error('The package does not contain a runtime entry.');
}
