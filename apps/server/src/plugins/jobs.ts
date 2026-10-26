import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import type { PluginJobSummary, PluginManagementCommand, PluginOwnerActionContext, PluginProgress } from '../../../../packages/protocol/src/plugins.ts';
import { atomicJson, optionalJson, withFileLock } from '../../../../packages/plugins/src/files.ts';
import { decodeArchive } from '../../../../packages/plugins/src/archive.ts';
import { canonical, digest, isBase64, packagePath, plainObject, pluginId, validDigest } from '../../../../packages/plugins/src/identity.ts';
import { validVersion } from '../../../../packages/plugins/src/semver.ts';
import { pluginLimits } from '../../../../packages/plugins/src/manifest.ts';

type SlowCommand = Extract<PluginManagementCommand, { kind: 'install' | 'update' | 'select' | 'uninstall' }>;
type JobRecord = PluginJobSummary & { format: 1; command: SlowCommand; ownerProcess: number; dismissedAt?: string; pendingId?: string };
type OwnedJob = { controller: AbortController; done: Promise<void>; record: JobRecord; lastPersist: number; stopping?: boolean };
const liveKey = Symbol.for('ada.plugin.owned-jobs');
const processState = globalThis as typeof globalThis & { [liveKey]?: Set<string> };
const liveJobs = processState[liveKey] ??= new Set<string>();
export class PluginJobs {
  private readonly active = new Map<string, OwnedJob>(); private readonly scope = new AsyncLocalStorage<string>(); private writes: Promise<void> = Promise.resolve(); private accepting = true;
  constructor(private readonly root: string, private readonly execute: (command: SlowCommand, context: PluginOwnerActionContext) => Promise<unknown>, private readonly interrupted: (record: PluginJobSummary & { pendingId?: string }) => Promise<void>) {}
  async list(): Promise<PluginJobSummary[]> {
    const files = await readdir(this.root).catch(error => { if (error.code === 'ENOENT') return []; throw error; }), result: PluginJobSummary[] = [];
    for (const name of files.filter(name => /^[a-f0-9-]{36}\.json$/.test(name)).sort().reverse().slice(0, 64)) {
      const record = await optionalJson<JobRecord>(join(this.root, name)); if (!record) continue;
      if (record.dismissedAt) continue;
      const active = this.active.get(record.id)?.record ?? record;
      result.push({ id: active.id, kind: active.kind, status: active.status, acceptedAt: active.acceptedAt, updatedAt: active.updatedAt, ...(active.pendingId ? { pendingId: active.pendingId } : {}), ...(active.progress ? { progress: active.progress } : {}), ...(active.error ? { error: active.error } : {}) });
    }
    return result.sort((a, b) => b.acceptedAt.localeCompare(a.acceptedAt));
  }
  async recover() {
    await mkdir(this.root, { recursive: true });
    await withFileLock(join(this.root, 'recovery.lock'), async () => {
      for (const name of (await readdir(this.root)).filter(name => /^[a-f0-9-]{36}\.json$/.test(name))) {
        const path = join(this.root, name), record = await optionalJson<JobRecord>(path); if (!record || !['accepted', 'running'].includes(record.status) || this.active.has(record.id) || liveJobs.has(join(this.root, record.id))) continue;
        let alive = false; if (record.ownerProcess !== process.pid) { try { process.kill(record.ownerProcess, 0); alive = true; } catch { /* An exited owner's work is never replayed automatically. */ } }
        if (alive) continue;
        record.status = 'interrupted'; record.error = 'Plugin operation was interrupted. Its inputs and candidate evidence were retained. Review before retrying.'; record.updatedAt = new Date().toISOString(); await atomicJson(path, record); await this.interrupted(record);
      }
    });
  }
  private async normalize(command: SlowCommand, id: string): Promise<SlowCommand> {
    const allowed = command.kind === 'install' ? ['kind', 'source'] : command.kind === 'select' ? ['kind', 'expectedGeneration', 'packages'] : command.kind === 'update' ? ['kind', 'expectedGeneration', 'package', 'source'] : ['kind', 'expectedGeneration', 'package', 'disableDependents'];
    if (Object.keys(command).some(key => !allowed.includes(key))) throw new Error('Unknown plugin operation field.');
    const reference = (value: unknown) => { if (!plainObject(value) || Object.keys(value).some(key => !['id', 'version', 'digest'].includes(key)) || !pluginId(value.id) || !validVersion(value.version) || !validDigest(value.digest)) throw new Error('Invalid selected plugin identity.'); };
    if (command.kind !== 'install' && (!Number.isSafeInteger(command.expectedGeneration) || command.expectedGeneration < 0)) throw new Error('Invalid expected plugin generation.');
    if (command.kind === 'update' || command.kind === 'uninstall') reference(command.package);
    if (command.kind === 'uninstall' && command.disableDependents !== undefined && typeof command.disableDependents !== 'boolean') throw new Error('Dependent package disabling must be explicitly confirmed.');
    if (command.kind === 'select') {
      if (!Array.isArray(command.packages) || command.packages.length > 256) throw new Error('A plugin selection may contain at most 256 package IDs.');
      for (const item of command.packages) {
        if (!plainObject(item) || Object.keys(item).some(key => !['package', 'enabled', 'grants', 'grantRevision'].includes(key)) || typeof item.enabled !== 'boolean' || !Array.isArray(item.grants) || item.grants.length > 128 || item.grants.some(grant => typeof grant !== 'string' || !/^[a-z][a-z0-9.*-]{0,127}$/.test(grant)) || !Number.isSafeInteger(item.grantRevision) || item.grantRevision < 0) throw new Error('Invalid selected plugin grants.'); reference(item.package);
      }
    }
    const source = command.kind === 'install' || command.kind === 'update' ? command.source : undefined;
    if (source) {
      if (!plainObject(source)) throw new Error('Invalid plugin source.');
      const sourceKeys = source.kind === 'local' ? ['kind', 'path'] : source.kind === 'archive' ? ['kind', 'path', 'sha256'] : source.kind === 'bundle' ? ['kind', 'base64', 'sha256'] : source.kind === 'git' ? ['kind', 'url', 'commit', 'ref', 'subdirectory'] : source.kind === 'catalog' ? ['kind', 'catalog', 'id', 'version', 'sha256'] : [];
      if (!sourceKeys.length || Object.keys(source).some(key => !sourceKeys.includes(key))) throw new Error('Unknown plugin source field.');
      if ((source.kind === 'local' || source.kind === 'archive') && (typeof source.path !== 'string' || source.path.length > 32768 || source.path.includes('\0'))) throw new Error('Invalid local plugin path.');
      if (source.kind === 'git' && (typeof source.url !== 'string' || source.url.length > 8192 || source.ref !== undefined && (typeof source.ref !== 'string' || source.ref.length > 256) || source.commit !== undefined && (typeof source.commit !== 'string' || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(source.commit)))) throw new Error('Invalid Git plugin source.');
      if (source.kind === 'git' && source.subdirectory !== undefined) packagePath(source.subdirectory);
      if ((source.kind === 'archive' || source.kind === 'catalog') && source.sha256 !== undefined && !validDigest(source.sha256)) throw new Error('Invalid plugin archive digest.');
      if (source.kind === 'catalog' && (typeof source.catalog !== 'string' || source.catalog.length > 8192 || !pluginId(source.id) || !validVersion(source.version))) throw new Error('Invalid catalog selection.');
      const remote = source.kind === 'catalog' ? source.catalog : source.kind === 'git' && !/^(?:[a-zA-Z]:[\\/]|\/)/.test(source.url) ? source.url : undefined;
      if (remote !== undefined) { const url = new URL(remote); if (url.username || url.password || url.protocol !== 'https:') throw new Error('Plugin sources require HTTPS URLs without embedded credentials.'); }
    }
    if (source?.kind !== 'bundle') { if (Buffer.byteLength(canonical(command)) > 2_000_000) throw new Error('Plugin operation metadata exceeds its limit.'); return structuredClone(command); }
    if (source.base64.length > Math.ceil(pluginLimits.archiveBytes / 3) * 4 || !isBase64(source.base64)) throw new Error('Transferred plugin input exceeds its limit.');
    const bytes = Buffer.from(source.base64, 'base64'); if (digest(bytes) !== source.sha256) throw new Error('Transferred plugin input failed its digest check.'); decodeArchive(bytes);
    const path = join(this.root, id + '.ada-plugin'); await writeFile(path, bytes, { flag: 'wx', mode: 0o600 });
    return { ...command, source: { kind: 'archive', path, sha256: source.sha256 } } as SlowCommand;
  }
  async submit(command: SlowCommand, owner: PluginOwnerActionContext) {
    if (!this.accepting || owner.signal.aborted || !await owner.authorize()) throw new Error('Plugin manager is not accepting work.');
    await mkdir(this.root, { recursive: true }); const id = randomUUID(), normalized = await this.normalize(command, id), now = new Date().toISOString();
    const record: JobRecord = { format: 1, id, kind: command.kind, command: normalized, status: 'accepted', acceptedAt: now, updatedAt: now, ownerProcess: process.pid }; await atomicJson(join(this.root, id + '.json'), record);
    const job: OwnedJob = { controller: new AbortController(), done: Promise.resolve(), record, lastPersist: 0 }; this.active.set(id, job); liveJobs.add(join(this.root, id));
    // The completion promise stays owned until close/cancellation joins it. No operation outlives this manager.
    job.done = this.scope.run(id, async () => {
      try {
        record.status = 'running'; record.updatedAt = new Date().toISOString(); await atomicJson(join(this.root, id + '.json'), record);
        await this.execute(normalized, { ...owner, signal: job.controller.signal, authorize: async () => !job.controller.signal.aborted && await owner.authorize() });
        record.status = job.controller.signal.aborted ? 'cancelled' : 'completed';
      } catch (error) { record.status = job.controller.signal.aborted ? 'cancelled' : 'failed'; record.error = error instanceof Error ? error.message.slice(0, 4000) : 'Plugin operation failed.'; }
      finally {
        record.updatedAt = new Date().toISOString();
        try { await this.writes; await atomicJson(join(this.root, id + '.json'), record); this.active.delete(id); }
        catch { record.status = 'failed'; record.error = 'The plugin result could not be saved. Inspect retained inputs before retrying.'; }
        liveJobs.delete(join(this.root, id));
      }
    });
    return id;
  }
  progress(value: PluginProgress) {
    const id = this.scope.getStore(), job = id ? this.active.get(id) : undefined; if (!job || job.stopping) return;
    const changedPhase = job.record.progress?.phase !== value.phase; job.record.progress = value; job.record.updatedAt = value.at;
    if (changedPhase || Date.now() - job.lastPersist > 500) {
      job.lastPersist = Date.now(); const snapshot = structuredClone(job.record);
      this.writes = this.writes.then(() => atomicJson(join(this.root, job.record.id + '.json'), snapshot)).catch(() => { job.record.error = 'Plugin progress could not be saved. Inputs remain retained.'; });
    }
  }
  async cancel() { const jobs = [...this.active.values()]; for (const job of jobs) job.controller.abort(); await Promise.all(jobs.map(job => job.done)); await this.writes; }
  async bindPending(pendingId: string) {
    const id = this.scope.getStore(), job = id ? this.active.get(id) : undefined; if (!job) return;
    if (job.record.pendingId && job.record.pendingId !== pendingId) throw new Error('Plugin job already owns a different pending composition.');
    job.record.pendingId = pendingId;
    this.writes = this.writes.then(() => atomicJson(join(this.root, job.record.id + '.json'), structuredClone(job.record))); await this.writes;
  }
  async cancelPending(pendingId: string) { const jobs = [...this.active.values()].filter(job => job.record.pendingId === pendingId); for (const job of jobs) job.controller.abort(); await Promise.all(jobs.map(job => job.done)); await this.writes; }
  async inspectJob(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid plugin job identity.');
    const record = this.active.get(id)?.record ?? await optionalJson<JobRecord>(join(this.root, id + '.json'));
    if (!record || record.id !== id) throw new Error('Plugin job was not found.');
    return { id: record.id, status: record.status, pendingId: record.pendingId };
  }
  async cancelJob(id: string) {
    const record = await this.inspectJob(id), job = this.active.get(id);
    if (!job) { if (['accepted', 'running'].includes((await this.inspectJob(record.id)).status)) throw new Error('This plugin job is owned by another manager. Its process cleanup cannot be confirmed here.'); return; }
    if (job.stopping) { await job.done; return; }
    job.stopping = true;
    job.record.progress = { id, phase: 'stopping', detail: 'Waiting for this operation\'s owned process and file cleanup.', at: new Date().toISOString() }; job.record.updatedAt = job.record.progress.at;
    this.writes = this.writes.then(() => atomicJson(join(this.root, id + '.json'), structuredClone(job.record)));
    try { await this.writes; } catch (error) { job.stopping = false; throw error; }
    job.controller.abort(); await job.done; await this.writes;
  }
  async dismiss(id: string) {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid plugin job identity.');
    const path = join(this.root, id + '.json'); await withFileLock(path + '.lock', async () => {
      const record = await optionalJson<JobRecord>(path); if (!record || record.id !== id) throw new Error('Plugin job was not found.');
      if (['accepted', 'running'].includes(record.status)) throw new Error('Cancel running plugin work before dismissing its notice.');
      record.dismissedAt = new Date().toISOString(); await atomicJson(path, record);
    });
  }
  async suspend() { this.accepting = false; await this.cancel(); }
  resume() { this.accepting = true; }
  async close() { await this.suspend(); }
}
