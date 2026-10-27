import { canonical } from '../../../../packages/plugins/src/identity.ts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readdir, rename, link, unlink } from 'node:fs/promises';
import { join, resolve, isAbsolute, basename } from 'node:path';
import type { ReleaseReference, RuntimeSwitch } from '../../../../packages/protocol/src/self-change.ts';
import { sameRelease } from './releases.ts';
import { readStoredFile, writeStoredFile } from '../../../../packages/security/src/files.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { requireCurrentBase, sourceManifest } from './base.ts';
import { withReleaseLock } from './release-lock.ts';
import { restoreVersions } from './restore-versions.ts';

export type EngineInstallation = { node: string; server: string; desktop: string };
export type EngineMigration = { package: ReleaseReference; direction: 'forward' | 'reverse'; hash: string; fromSchema: string; toSchema: string; lower: ReleaseReference | null };
export type EngineSelection = { version: 1; current: ReleaseReference | null; previous: ReleaseReference | null; checkpointId: string; adoptedAt: string; handoffId?: string; migration?: EngineMigration };
export type EngineHandoff = { version: 1; request: RuntimeSwitch; checkpointId: string; installed: EngineInstallation;
  module: ReleaseReference | null; phase: 'prepared' | 'starting' | 'restoring' | 'committed' | 'failed'; startup?: boolean; desktopPid?: number; managerPid?: number; migration?: EngineMigration; error?: string };
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const validReference = (value: ReleaseReference | null) => value === null || Boolean(value && uuid.test(value.id) && /^[a-f0-9]{64}$/.test(value.hash));
const validMigration = (value?: EngineMigration) => value === undefined || Boolean(value && value.package && validReference(value.package) && ['forward', 'reverse'].includes(value.direction) && [value.hash, value.fromSchema, value.toSchema].every(hash => /^[a-f0-9]{64}$/.test(hash)) && validReference(value.lower));
const critical = (path: string) => ['active.json', 'state.json', 'installed.json'].includes(basename(path));
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function validState(path: string, value: unknown) {
  if (!critical(path)) return true;
  if (!value || typeof value !== 'object') return false;
  if (basename(path) === 'installed.json') {
    const entry = value as EngineInstallation;
    return [entry.node, entry.server, entry.desktop].every(path => typeof path === 'string' && isAbsolute(path));
  }
  if (basename(path) === 'active.json') {
    const entry = value as EngineSelection;
    return entry.version === 1 && validReference(entry.current) && validReference(entry.previous) && uuid.test(entry.checkpointId) && validMigration(entry.migration);
  }
  const entry = value as EngineHandoff;
  return entry.version === 1 && Boolean(entry.request) && uuid.test(entry.request.id) && validReference(entry.request.target) && validReference(entry.request.expected) &&
    validReference(entry.module) && uuid.test(entry.checkpointId) && validMigration(entry.migration) && ['prepared', 'starting', 'restoring', 'committed', 'failed'].includes(entry.phase);
}

/** Files used before any candidate opens SQLite. They contain no owner content. */
export class EngineState {
  readonly root: string;
  constructor(directory: string) { this.root = resolve(directory, 'engine-releases'); }
  path(id: string, name: string) {
    if (!uuid.test(id) || !/^[a-z-]+\.json$/.test(name)) throw new Error('Invalid engine handoff identity.');
    return join(this.root, 'handoffs', id, name);
  }
  async read<T>(path: string): Promise<T | null> {
    try {
      const value = JSON.parse((await readStoredFile(path)).toString('utf8')) as T;
      if (!validState(path, value)) throw new Error('Invalid retained engine state.');
      return value;
    } catch (error) {
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      if (critical(path)) {
        try {
          const recovery = JSON.parse((await readStoredFile(`${path}.recovery`)).toString('utf8'));
          if (recovery.hash !== digest(recovery.value) || !validState(path, recovery.value)) throw new Error('The recovery state is invalid.');
          return recovery.value as T;
        } catch (failure) { if ((failure as NodeJS.ErrnoException).code !== 'ENOENT') throw failure; }
      }
      if (missing) return null; throw error;
    }
  }
  async write(path: string, value: unknown, exclusive = false) {
    return basename(path) === 'active.json' ? withReleaseLock(resolve(this.root, '..'), () => this.publishWrite(path, value, exclusive)) : this.publishWrite(path, value, exclusive);
  }
  private async publishWrite(path: string, value: unknown, exclusive = false) {
    if (!validState(path, value)) throw new Error('Invalid engine state publication.');
    await mkdir(resolve(path, '..'), { recursive: true });
    if (critical(path) && !exclusive) {
      const previous = await this.read(path) ?? value;
      await this.write(`${path}.recovery`, { value: previous, hash: digest(previous) });
    }
    const temporary = `${path}.${randomUUID()}.tmp`, bytes = Buffer.from(JSON.stringify(value));
    if (bytes.includes(Buffer.from('"token":'))) await writeStoredFile(temporary, bytes);
    else {
      const file = await open(temporary, 'wx', 0o600);
      try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    }
    if (exclusive) {
      try { await link(temporary, path); } finally { await unlink(temporary); }
      if (critical(path)) await this.write(`${path}.recovery`, { value, hash: digest(value) });
    }
    else {
      for (let attempt = 0; ; attempt++) {
        try { await rename(temporary, path); break; }
        catch (error) {
          if (attempt >= 19 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
          await delay(Math.min(25 * (attempt + 1), 200));
        }
      }
      if (critical(path)) await this.write(`${path}.recovery`, { value, hash: digest(value) });
    }
  }
  async installation(value?: EngineInstallation) {
    const path = join(this.root, 'installed.json');
    if (value) {
      if (![value.node, value.server, value.desktop].every(isAbsolute)) throw new Error('Engine installation paths must be absolute.');
      try { await this.write(path, value, true); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    }
    const saved = await this.read<EngineInstallation>(path);
    if (!saved || ![saved.node, saved.server, saved.desktop].every(path => typeof path === 'string' && isAbsolute(path))) throw new Error('The installed recovery package is unavailable.');
    return saved;
  }
  async selection() {
    const value = await this.read<EngineSelection>(join(this.root, 'active.json'));
    if (value && (value.version !== 1 || !validReference(value.current) || !validReference(value.previous) || !uuid.test(value.checkpointId))) throw new Error('Invalid engine selection.');
    return value;
  }
  async select(target: ReleaseReference | null, expected: ReleaseReference | null, checkpointId: string, handoffId?: string, migration?: EngineMigration) {
    return withReleaseLock(resolve(this.root, '..'), async () => {
      if (!validReference(target) || !validReference(expected) || !uuid.test(checkpointId)) throw new Error('Invalid engine selection.');
      const current = await this.selection();
      if (!sameRelease(current?.current ?? null, expected)) {
        if (current && sameRelease(current.current, target) && sameRelease(current.previous, expected) && current.checkpointId === checkpointId) return current;
        throw new Error('The engine selection changed before activation.');
      }
      if (handoffId !== undefined && !uuid.test(handoffId)) throw new Error('Invalid engine handoff identity.');
      const next: EngineSelection = { version: 1, current: target, previous: expected, checkpointId, adoptedAt: new Date().toISOString(), ...(handoffId ? { handoffId } : {}), ...(migration ? { migration } : {}) };
      await this.publishWrite(join(this.root, 'active.json'), next); return next;
    });
  }
  async request(request: RuntimeSwitch) { return withReleaseLock(resolve(this.root, '..'), () => this.publishRequest(request)); }
  private async publishRequest(request: RuntimeSwitch) {
    if(request.mode==='adopt'&&request.target){const target=await sourceManifest(resolve(this.root,'..'),'engine-releases',request.target);const plan=target.pluginSelection;if(plan){if(plan.namespace!=='plugins')throw new Error('This composition belongs to the local desktop Setup path.');const expected={pendingId:plan.pendingId,expectedGeneration:plan.expectedGeneration,desired:plan.desired,buildCompositionDigest:target.composition!.digest};if(request.pluginComposition&&canonical(request.pluginComposition)!==canonical(expected))throw new Error('The request differs from the artifact generation seal.');request={...request,pluginComposition:expected};}}
    if (!uuid.test(request.id) || request.taskId !== null && !uuid.test(request.taskId) || !validReference(request.target) || !validReference(request.expected) ||
        !['adopt', 'restore'].includes(request.mode) || !request.reason.trim()) throw new Error('Invalid engine request.');
    const path = join(this.root, 'requests', `${request.id}.json`), prior = await this.read<RuntimeSwitch>(path);
    if (prior) {
      if (prior.taskId !== request.taskId || prior.mode !== request.mode || prior.reason !== request.reason ||
          !sameRelease(prior.target, request.target) || !sameRelease(prior.expected, request.expected) || canonical(prior.pluginComposition??null)!==canonical(request.pluginComposition??null)) throw new Error('That engine request identity is already used.');
      return { id: request.id, requested: true, deployed: false };
    }
    const selected = await this.selection();
    if (!sameRelease(selected?.current ?? null, request.expected)) throw new Error('The selected engine changed. Read runtime_state again.');
    if (sameRelease(request.target, request.expected)) throw new Error('That engine is already active.');
    if (request.mode === 'adopt' && !request.target || request.mode === 'restore' && (!selected || !sameRelease(selected.previous, request.target) && !(await this.restoreVersions()).some(version => version.available && sameRelease(version.reference, request.target)))) throw new Error('Choose an evaluated package or an available previously running version.');
    if (request.mode === 'adopt') {
      const source = await sourceManifest(resolve(this.root, '..'), 'engine-releases', request.target!);
      await requireCurrentBase(resolve(this.root, '..'), source.base, source.proposalId);
    }
    await this.write(path, request, true);
    return { id: request.id, requested: true, deployed: false };
  }
  async requests() {
    let names: string[];
    const folder = join(this.root, 'requests');
    try { names = await readdir(folder); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const values: RuntimeSwitch[] = [];
    for (const name of names.filter(name => uuid.test(name.slice(0, -5)) && name.endsWith('.json'))) {
      const value = await this.read<RuntimeSwitch>(join(folder, name));
      if (!value || `${value.id}.json` !== name || !validReference(value.target) || !validReference(value.expected)) throw new Error('Invalid retained engine request.');
      values.push(value);
    }
    return values.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  async status() {
    const handoffs = await this.handoffs(), selection = await this.selection();
    const changes = [];
    for (const request of await this.requests()) {
      const handoff = handoffs.find(value => value.request.id === request.id);
      const rejected = await this.read<{ error: string }>(this.path(request.id, 'rejected.json'));
      const recovery = await this.read<{ error: string }>(this.path(request.id, 'recovery-required.json'));
      const status = rejected ? 'rejected' as const : handoff?.phase === 'committed' ? 'adopted' as const : handoff?.phase === 'failed' ? 'failed' as const : 'pending' as const;
      changes.push({ id: request.id, mode: request.mode, createdAt: request.createdAt, status, error: rejected?.error ?? (status === 'pending' ? recovery?.error : undefined) ?? handoff?.error });
    }
    const desktop = await this.read<{ reference: ReleaseReference | null; error: string }>(join(this.root, 'desktop-failed.json'));
    const actual = await this.read<{ reference: ReleaseReference | null; observedAt: string }>(join(this.root, 'desktop-status.json'));
    return { selection: selection ? { ...selection, provisional: Boolean(selection.current) } : null, changes, versions: await this.restoreVersions(),
      ...(actual || desktop && sameRelease(desktop.reference, selection?.current ?? null) ? { desktop: { reference: actual?.reference ?? null, observedAt: actual?.observedAt ?? '',
        ...(desktop && sameRelease(desktop.reference, selection?.current ?? null) ? { error: desktop.error } : {}) } } : {}) };
  }
  async restoreVersions() {
    const history = (await this.handoffs()).filter(item => item.phase === 'committed').flatMap(item => [item.request.expected, item.request.target]);
    return restoreVersions(resolve(this.root, '..'), 'engine-releases', await this.selection(), history);
  }
  async prepare(value: EngineHandoff) {
    const { request } = value;
    if (value.version !== 1 || value.phase !== 'prepared' || !validReference(request.target) || !validReference(request.expected) ||
        !uuid.test(request.id) || !uuid.test(value.checkpointId) || !request.reason.trim()) throw new Error('Invalid engine handoff.');
    const unfinished = (await this.handoffs()).find(item => !['committed', 'failed'].includes(item.phase));
    if (unfinished) throw new Error('Another engine handoff is unfinished.');
    if (!sameRelease((await this.selection())?.current ?? null, value.startup ? request.target : request.expected)) throw new Error('The engine changed before its safe point.');
    await this.write(this.path(request.id, 'state.json'), value, true); return value;
  }
  async handoffs() {
    const folder = join(this.root, 'handoffs'); let names: string[];
    try { names = await readdir(folder); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []; throw error; }
    const values: EngineHandoff[] = [];
    for (const name of names.filter(name => uuid.test(name))) {
      const value = await this.read<EngineHandoff>(this.path(name, 'state.json'));
      if (!value) continue; // Desktop handoffs and unpublished preparations have no server state.
      if (value.version !== 1 || value.request.id !== name || !validReference(value.request.target) || !validReference(value.request.expected) ||
          !['prepared', 'starting', 'restoring', 'committed', 'failed'].includes(value.phase)) throw new Error('Invalid retained engine handoff.');
      values.push(value);
    }
    return values.sort((a, b) => a.request.createdAt.localeCompare(b.request.createdAt));
  }
  async update(value: EngineHandoff, phase: EngineHandoff['phase'], error?: string) {
    const next = { ...value, phase, ...(error ? { error } : {}) };
    await this.write(this.path(value.request.id, 'state.json'), next); return next;
  }
}
