import { randomUUID, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { PluginCatalog, PluginLibraryState, PluginManagementCommand, PluginRef, PluginSelection } from '../../../../packages/protocol/src/plugins.ts';
import type { PluginUpdate, PluginUpdateReview, PluginUpdateBatchReview, PluginUpdateProgress, PluginUpdateOperation, UpdateState } from '../../../../packages/protocol/src/updates.ts';
import { setTimeout as delay } from 'node:timers/promises';
import { groupPluginUpdates } from '../../../../packages/protocol/src/updates.ts';
import { canonical, plainObject, samePlugin } from '../../../../packages/plugins/src/identity.ts';
import { compareVersions } from '../../../../packages/plugins/src/semver.ts';
import { atomicJson, optionalJson } from '../../../../packages/plugins/src/files.ts';
import { checkAdaRelease, downloadAdaUpdate } from './releases.ts';
import { GitHubUpdateAccessError, type GitHubReleaseAccess } from './github.ts';

type Host = 'server' | 'desktop';
export const officialPluginCatalog = 'https://raw.githubusercontent.com/zF4ke/ada-plugins/main/catalog.json';
export type UpdateDependencies = {
  version: string; directory: string; fetch?: typeof fetch; github?: GitHubReleaseAccess;
  library(host: Host): Promise<PluginLibraryState>;
  catalog(url: string, host: Host, hostId: string, signal: AbortSignal): Promise<PluginCatalog>;
  command(value: PluginManagementCommand, host: Host, hostId: string): Promise<unknown>;
  publish(state: UpdateState): void; launch(path: string): Promise<void>;
  updateTheme?(previous: PluginRef, next: PluginRef): Promise<unknown>;
  delay?(milliseconds: number): Promise<void>;
};

/** Checks discover metadata. Download, selection and Setup launch require distinct owner actions. */
export class UpdateService {
  private value: UpdateState;
  private lifetime = new AbortController();
  private checking?: Promise<UpdateState>;
  private checkController?: AbortController;
  private revision = 0;
  private ready?: { path: string; sha256: string; version: string };
  private reviews = new Map<string, PluginUpdateReview>();
  private batch?: PluginUpdateBatchReview;
  private timer?: ReturnType<typeof setInterval>;
  private initialTimer?: ReturnType<typeof setTimeout>;
  private started = false;
  private downloadController?: AbortController;
  private actionController?: AbortController;
  private actionSignal?: AbortSignal;
  private actionDone?: Promise<void>;
  private cancellation?: Promise<void>;
  private cancellationFailure?: unknown;
  private transfers = new Map<string, { jobId: string; host: Host; hostId: string }>();
  private transferCancellations = new Map<string, Promise<void>>();
  private operationCancellations = new Map<string, Promise<void>>();
  private actionOperations = new Set<string>();
  private operations = new Map<string, PluginUpdateOperation>();
  private operationsLoaded = false;
  private operationTimer?: ReturnType<typeof setTimeout>;
  private operationWrites: Promise<void> = Promise.resolve();
  private get signal() { return this.actionSignal ?? this.lifetime.signal; }
  constructor(private readonly options: UpdateDependencies) {
    this.value = { revision: 0, currentVersion: options.version, settings: { automatic: true, experimental: false }, checking: false, plugins: [], errors: [] };
  }
  async initialize() {
    try {
      const saved = await optionalJson<unknown>(join(this.options.directory, 'desktop/updates.json'));
      if (saved !== null) {
        if (!plainObject(saved) || typeof saved.automatic !== 'boolean' || typeof saved.experimental !== 'boolean') throw new Error('Invalid update preferences.');
        this.value.settings = { automatic: saved.automatic, experimental: saved.experimental };
        if (!saved.experimental && this.value.ada?.experimental) this.value.ada = undefined;
      }
    } catch {
      this.value.settings.automatic = false;
      this.value.errors = ['Could not read update preferences. Choose your settings again.'];
    }
    if (!this.operationsLoaded) {
      this.operationsLoaded = true;
      try {
        const saved = await optionalJson<unknown>(join(this.options.directory, 'desktop/update-operations.json'));
        if (saved !== null) {
          if (!plainObject(saved) || saved.format !== 1 || !Array.isArray(saved.operations) || saved.operations.length > 64) throw new Error('Invalid update progress.');
          for (const raw of saved.operations) {
            if (!plainObject(raw) || ![raw.id, raw.jobId].every(value => typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value)) || !['server', 'desktop'].includes(String(raw.host)) || typeof raw.hostId !== 'string' || !raw.hostId || raw.hostId.length > 256 || typeof raw.name !== 'string' || raw.name.length > 1000) throw new Error('Invalid update progress.');
            const operation = { id: raw.id as string, jobId: raw.jobId as string, host: raw.host as Host, hostId: raw.hostId, name: raw.name };
            this.operations.set(operation.id, operation);
          }
        }
      } catch { this.operations.clear(); this.value.errors.push('Saved update progress is unavailable. Open Plugins to inspect its operations.'); }
      this.value.pluginOperations = [...this.operations.values()]; this.pollOperationsSoon();
    }
  }
  state(): UpdateState { return structuredClone(this.value); }
  private publish() { this.value.pluginOperations = [...this.operations.values()]; this.value.revision++; this.options.publish(this.state()); return this.state(); }
  start() {
    if (this.timer) return;
    this.started = true;
    const automatic = () => { void this.automaticCheck(); };
    this.initialTimer = setTimeout(automatic, 20000);
    this.timer = setInterval(automatic, 6 * 60 * 60 * 1000);
    this.initialTimer.unref(); this.timer.unref();
  }
  close() { this.started = false; clearTimeout(this.initialTimer); clearTimeout(this.operationTimer); clearInterval(this.timer); this.lifetime.abort(); this.checkController?.abort(); this.downloadController?.abort(); this.actionController?.abort(); }
  private async saveOperations() {
    const snapshot = [...this.operations.values()];
    this.operationWrites = this.operationWrites.catch(() => undefined).then(() => atomicJson(join(this.options.directory, 'desktop/update-operations.json'), { format: 1, operations: snapshot }));
    try { await this.operationWrites; } catch { this.value.errors = [...new Set([...this.value.errors, 'Update progress could not be saved. Open Plugins to inspect the operation after restarting.'])]; }
  }
  private pollOperationsSoon() {
    if (this.operationTimer || !this.operations.size || this.lifetime.signal.aborted) return;
    this.operationTimer = setTimeout(() => { this.operationTimer = undefined; void this.pollOperations(); }, 1000); this.operationTimer.unref();
  }
  private async pollOperations() {
    let changed = false;
    for (const [id, operation] of this.operations) {
      try {
        const library = await this.options.library(operation.host);
        if (!this.operations.has(id) || operation.cancelling || library.host.id !== operation.hostId) continue;
        const job = library.jobs?.find(job => job.id === operation.jobId);
        if (job && ['accepted', 'running'].includes(job.status)) { operation.phase = job.progress?.phase; continue; }
        this.operations.delete(id); changed = true;
        if (job?.status === 'failed' || job?.status === 'interrupted') this.value.errors = [...new Set([...this.value.errors, job.error ?? `${operation.name} could not finish.`])];
      } catch { /* Keep the original host binding while it is unavailable. */ }
    }
    if (!this.lifetime.signal.aborted) { if (changed) await this.saveOperations(); this.publish(); this.pollOperationsSoon(); }
  }
  private async requestSelection(command: PluginManagementCommand, host: Host, hostId: string, name: string) {
    this.signal.throwIfAborted();
    if (this.operations.size >= 64) throw new Error('Finish or cancel the existing plugin updates first.');
    const result = await this.options.command(command, host, hostId);
    if (plainObject(result) && typeof result.operationId === 'string') {
      const operation: PluginUpdateOperation = { id: randomUUID(), jobId: result.operationId, host, hostId, name };
      this.operations.set(operation.id, operation); this.actionOperations.add(operation.id); await this.saveOperations(); this.publish(); this.pollOperationsSoon();
      if (this.signal.aborted) await this.cancelUpdate(operation.id);
    }
    this.signal.throwIfAborted();
  }
  private cancelTransfer(transfer: { jobId: string; host: Host; hostId: string }) {
    let cancellation = this.transferCancellations.get(transfer.jobId);
    if (!cancellation) { cancellation = this.options.command({ kind: 'cancel-job', jobId: transfer.jobId }, transfer.host, transfer.hostId).then(() => undefined).catch(error => { this.cancellationFailure = error; throw error; }); this.transferCancellations.set(transfer.jobId, cancellation); }
    return cancellation;
  }
  async cancelUpdate(id?: string) {
    if (id) {
      const pending = this.operationCancellations.get(id); if (pending) return pending;
      const operation = this.operations.get(id); if (!operation) throw new Error('This update operation has finished.');
      const cancellation = (async () => {
        const library = await this.options.library(operation.host); if (library.host.id !== operation.hostId) throw new Error('Reconnect to the original update host before cancelling.');
        operation.cancelling = true; this.publish();
        try { await this.options.command({ kind: 'cancel-job', jobId: operation.jobId }, operation.host, operation.hostId); this.operations.delete(id); this.value.notice = 'Update operation stopped.'; await this.saveOperations(); }
        finally { operation.cancelling = false; this.publish(); }
      })();
      this.operationCancellations.set(id, cancellation);
      try { await cancellation; } finally { this.operationCancellations.delete(id); }
      return;
    }
    if (this.value.checking && !this.value.activity) { this.checkController?.abort(); this.revision++; this.checking = undefined; this.value.checking = false; this.publish(); return; }
    if (!this.actionController || !this.value.activity || this.value.activity.kind === 'ada-open') return;
    const done = this.actionDone;
    if (this.cancellation) { await this.cancellation; await done; return; }
    this.value.activity.cancelling = true; this.publish(); this.actionController.abort(); this.downloadController?.abort();
    this.cancellation = (async () => {
      for (const id of this.actionOperations) if (this.operations.has(id)) await this.cancelUpdate(id);
      for (const transfer of this.transfers.values()) {
        const library = await this.options.library(transfer.host);
        if (library.host.id !== transfer.hostId) throw new Error('Reconnect to the original update host before cancelling.');
        await this.cancelTransfer(transfer);
      }
    })().catch(error => { this.cancellationFailure = error; throw error; });
    await this.cancellation; await done;
  }
  private async automaticCheck() {
    if (!this.started) return;
    await this.initialize();
    if (!this.started) return;
    this.publish();
    if (this.value.settings.automatic) await this.check();
  }
  async configure(raw: unknown) {
    if (this.value.activity) throw new Error('Wait for the current update action to finish.');
    if (!plainObject(raw) || Object.keys(raw).some(key => !['automatic', 'experimental'].includes(key)) || typeof raw.automatic !== 'boolean' || typeof raw.experimental !== 'boolean') throw new Error('Choose valid update settings.');
    const settings = { automatic: raw.automatic, experimental: raw.experimental };
    await atomicJson(join(this.options.directory, 'desktop/updates.json'), settings);
    this.checkController?.abort(); this.revision++; this.checking = undefined;
    this.value = { ...this.value, settings, checking: false, errors: [], ada: settings.experimental === this.value.settings.experimental ? this.value.ada : undefined };
    this.publish(); return settings.automatic ? this.check() : this.state();
  }
  connectionChanged() {
    this.checkController?.abort(); this.revision++; this.checking = undefined;
    this.value = { ...this.value, checking: false, plugins: this.value.plugins.filter(item => item.host !== 'server') };
    this.reviews.clear(); this.batch = undefined; this.value.pluginReview = undefined; this.value.pluginBatchReview = undefined; this.value.pluginProgress = undefined; this.publish();
    if (this.started) void this.automaticCheck();
  }
  check(): Promise<UpdateState> {
    if (this.value.activity) return Promise.resolve(this.state());
    if (this.checking) return this.checking;
    const revision = ++this.revision, controller = this.checkController = new AbortController();
    const signal = AbortSignal.any([controller.signal, this.lifetime.signal, AbortSignal.timeout(90000)]);
    this.value = { ...this.value, checking: true }; this.publish();
    const request = (async () => {
      const results = await Promise.allSettled([
        checkAdaRelease(this.options.version, this.value.settings.experimental, signal, this.options.fetch, this.options.github),
        this.scan('desktop', signal), this.scan('server', signal),
      ]);
      if (signal.aborted || revision !== this.revision) {
        if (revision === this.revision) { this.value = { ...this.value, checking: false, errors: ['The update check timed out. Try again.'] }; this.publish(); }
        return this.state();
      }
      const [ada, desktop, server] = results;
      this.value = { ...this.value, checking: false, checkedAt: new Date().toISOString(),
        ada: ada.status === 'fulfilled' ? ada.value : this.value.ada,
        plugins: [...(desktop.status === 'fulfilled' ? desktop.value : this.value.plugins.filter(item => item.host === 'desktop')),
          ...(server.status === 'fulfilled' ? server.value : this.value.plugins.filter(item => item.host === 'server'))],
        errors: [ada.status === 'rejected' ? ada.reason instanceof GitHubUpdateAccessError ? ada.reason.message : 'Could not check Ada releases.' : '', desktop.status === 'rejected' ? 'Could not check desktop plugins.' : '', server.status === 'rejected' ? 'Could not check server plugins.' : ''].filter(Boolean) };
      return this.publish();
    })();
    this.checking = request;
    void request.finally(() => { if (this.checking === request) this.checking = undefined; });
    return request;
  }
  private async scan(host: Host, signal: AbortSignal): Promise<PluginUpdate[]> {
    const library = await this.options.library(host); signal.throwIfAborted();
    if (library.state.pending) return [];
    const installed = new Map<string, typeof library.installed[number]>();
    for (const item of library.installed) {
      if (!item.manifest.hosts.includes(host)) continue;
      // Library rows attest metadata. Acquisition and selection verify executable bytes.
      if (item.integrity === 'invalid' || library.state.active.uninstalled?.some(ref => samePlugin(ref, item.reference))) continue;
      const selected = library.state.active.packages.find(value => value.package.id === item.reference.id);
      if (selected && !samePlugin(selected.package, item.reference)) continue;
      const previous = installed.get(item.reference.id);
      if (!previous || compareVersions(item.reference.version, previous.reference.version) > 0) installed.set(item.reference.id, item);
    }
    if (installed.size > 256) throw new Error('Too many plugin update sources.');
    const catalogs = new Map<string, Promise<PluginCatalog>>(), updates: PluginUpdate[] = [];
    for (const item of installed.values()) {
      signal.throwIfAborted();
      const origin = item.receipt.origin, url = origin.kind === 'catalog' ? origin.catalog : origin.kind === 'bundled' ? officialPluginCatalog : undefined;
      if (!url) continue;
      if (!catalogs.has(url)) {
        if (catalogs.size >= 32) throw new Error('Too many plugin catalogs to check at once.');
        catalogs.set(url, this.options.catalog(url, host, library.host.id, signal));
      }
      const catalog = await catalogs.get(url)!; signal.throwIfAborted();
      const next = catalog.packages.filter(next => next.id === item.reference.id && compareVersions(next.version, item.reference.version) > 0).sort((a, b) => compareVersions(b.version, a.version))[0];
      if (next) updates.push({ id: randomUUID(), name: item.manifest.name, host, hostId: library.host.id, local: library.host.local, generation: library.state.active.generation,
        selected: library.state.active.packages.some(value => samePlugin(value.package, item.reference)), current: item.reference, version: next.version, catalog: url, sha256: next.sha256, bytes: next.bytes });
    }
    return updates;
  }
  private async current(update: PluginUpdate) {
    const library = await this.options.library(update.host);
    const selected = library.state.active.packages.find(item => item.package.id === update.current.id);
    const available = library.installed.some(item => item.integrity !== 'invalid' && (samePlugin(item.reference, update.current) || !update.selected && item.reference.id === update.current.id && item.reference.version === update.version && item.receipt.origin.kind === 'catalog' && item.receipt.origin.catalog === update.catalog && item.receipt.origin.digest === update.sha256));
    if (library.host.id !== update.hostId || library.state.active.generation !== update.generation || library.state.pending || !available || (update.selected ? !selected || !samePlugin(selected.package, update.current) : selected !== undefined)) throw new Error('The plugin host or selection changed. Check for updates again.');
    return library;
  }
  private async exclusive<T>(activity: NonNullable<UpdateState['activity']>, run: () => Promise<T>) {
    if (this.value.activity) throw new Error('Wait for the current update action to finish.');
    this.checkController?.abort(); this.revision++; this.checking = undefined; this.value.checking = false;
    const controller = this.actionController = new AbortController(); this.actionSignal = AbortSignal.any([controller.signal, this.lifetime.signal]); this.value.notice = undefined;
    this.cancellationFailure = undefined; this.actionOperations.clear();
    let complete!: () => void; this.actionDone = new Promise<void>(done => { complete = done; });
    this.value.activity = activity; this.publish();
    try { this.lifetime.signal.throwIfAborted(); return await run(); } catch (error) {
      if (controller.signal.aborted) await this.cancellation;
      if (activity.kind === 'plugins-download' || activity.kind === 'plugin-download') this.value.pluginProgress = this.value.pluginProgress?.map(item => ['queued', 'downloading', 'checking'].includes(item.status) ? { ...item, status: controller.signal.aborted && !this.cancellationFailure || item.status === 'queued' ? 'cancelled' : 'failed' } : item);
      if (controller.signal.aborted && !this.cancellationFailure) { this.reviews.clear(); this.batch = undefined; this.value.pluginReview = undefined; this.value.pluginBatchReview = undefined; if (activity.kind !== 'ada-download') this.value.notice = 'Update cancelled.'; throw new Error('Update cancelled.'); }
      throw error;
    } finally { try { await this.cancellation; } finally { this.cancellation = undefined; this.actionController = undefined; this.actionSignal = undefined; this.actionDone = undefined; this.value.activity = undefined; this.publish(); complete(); } }
  }
  downloadAda() { return this.exclusive({ kind: 'ada-download' }, async () => {
    const update = this.value.ada; if (!update) throw new Error('Check for an available Ada update first.');
    this.ready = undefined;
    const controller = this.downloadController = new AbortController();
    this.value.download = { version: update.version, bytes: 0, total: update.bytes, ready: false }; this.publish();
    try {
      const signal = AbortSignal.any([controller.signal, this.lifetime.signal, AbortSignal.timeout(10 * 60 * 1000)]);
      let lastProgress = 0;
      const path = await downloadAdaUpdate(update, join(this.options.directory, 'updates'), signal, bytes => { if (this.downloadController !== controller || signal.aborted || Date.now() - lastProgress < 150) return; lastProgress = Date.now(); this.value.download = { version: update.version, bytes, total: update.bytes, ready: false }; this.publish(); }, this.options.fetch, this.options.github);
      this.ready = { path, sha256: update.sha256, version: update.version };
      this.value.download = { version: update.version, bytes: update.bytes, total: update.bytes, ready: true }; return this.publish();
    } catch (failure) { this.value.download.error = controller.signal.aborted ? 'Download cancelled.' : failure instanceof Error ? failure.message : 'The update could not download.'; this.publish(); throw failure; }
    finally { if (this.downloadController === controller) this.downloadController = undefined; }
  }).then(() => this.state()); }
  cancelAdaDownload() { return this.cancelUpdate(); }
  openAdaSetup() { return this.exclusive({ kind: 'ada-open' }, async () => {
    if (!this.ready || createHash('sha256').update(await readFile(this.ready.path)).digest('hex') !== this.ready.sha256) throw new Error('Download and verify Ada before opening Setup.');
    await this.options.launch(this.ready.path);
  }); }
  private async downloadPlugin(update: PluginUpdate): Promise<PluginUpdateReview> {
    await this.current(update);
    const signal = this.signal; signal.throwIfAborted();
    this.value.pluginProgress = [...(this.value.pluginProgress ?? []).filter(item => item.id !== update.id), { id: update.id, status: 'downloading', bytes: 0, total: update.bytes }]; this.publish();
    const result = await this.options.command({ kind: 'install', source: { kind: 'catalog', catalog: update.catalog, id: update.current.id, version: update.version, sha256: update.sha256 } }, update.host, update.hostId);
    const jobId = plainObject(result) && typeof result.operationId === 'string' ? result.operationId : undefined;
    const transfer = jobId ? { jobId, host: update.host, hostId: update.hostId } : undefined;
    if (transfer) this.transfers.set(transfer.jobId, transfer);
    try {
    for (let attempt = 0; attempt < 150; attempt++) {
      signal.throwIfAborted(); const library = await this.current(update); signal.throwIfAborted();
      const job = jobId ? library.jobs?.find(item => item.id === jobId) : undefined;
      const transfer = job?.progress;
      const progress: PluginUpdateProgress = { id: update.id, status: transfer?.phase === 'validating' ? 'checking' as const : 'downloading' as const, bytes: transfer?.bytes ?? (transfer?.phase === 'validating' ? update.bytes : this.value.pluginProgress?.find(item => item.id === update.id)?.bytes ?? 0), total: transfer?.totalBytes ?? update.bytes };
      this.value.pluginProgress = [...(this.value.pluginProgress ?? []).filter(item => item.id !== update.id), progress]; this.publish();
      if (job && ['failed', 'interrupted', 'cancelled'].includes(job.status)) throw new Error(job.error ?? 'The plugin download stopped.');
      const replacement = library.installed.find(item => item.integrity !== 'invalid' && item.reference.id === update.current.id && item.reference.version === update.version && item.receipt.origin.kind === 'catalog' && item.receipt.origin.catalog === update.catalog && item.receipt.origin.digest === update.sha256);
      if (replacement && (!job || job.status === 'completed')) {
        this.value.pluginProgress = this.value.pluginProgress.map(item => item.id === update.id ? { ...item, status: 'ready', bytes: update.bytes, total: update.bytes } : item); this.publish();
        const selected = library.state.active.packages.find(item => samePlugin(item.package, update.current));
        const review = { id: randomUUID(), update, manifest: replacement.manifest, reference: replacement.reference, enabled: Boolean(selected?.enabled), currentGrants: selected?.grants ?? [] };
        return review;
      }
      if (attempt === 149) { if (jobId) await this.options.command({ kind: 'cancel-job', jobId }, update.host, update.hostId); throw new Error('The plugin download timed out. Review its operation in Plugins.'); }
      if (this.options.delay) { await this.options.delay(2000); signal.throwIfAborted(); }
      else await delay(2000, undefined, { signal });
    }
    throw new Error('The plugin download did not finish.');
    } catch (error) { if (signal.aborted && transfer) await this.cancelTransfer(transfer); throw error; }
    finally { if (transfer) { this.transfers.delete(transfer.jobId); this.transferCancellations.delete(transfer.jobId); } }
  }
  private updatedSelection(before: PluginSelection, review: PluginUpdateReview): PluginSelection {
    const grants = review.manifest.grants;
    return { ...before, package: review.reference, grants, grantRevision: before.grantRevision + Number(canonical([...grants].sort()) !== canonical([...before.grants].sort())) };
  }
  preparePlugin(id: string) { return this.exclusive({ kind: 'plugin-download', id }, async () => {
    const update = this.value.plugins.find(item => item.id === id); if (!update) throw new Error('Check for the current plugin update first.');
    this.value.pluginProgress = [{ id: update.id, status: 'queued', bytes: 0, total: update.bytes }]; this.publish();
    this.reviews.clear(); this.batch = undefined; this.value.pluginBatchReview = undefined; this.value.pluginReview = undefined;
    const review = await this.downloadPlugin(update);
    this.reviews.set(review.id, review); this.value.pluginReview = review; this.publish(); return structuredClone(review);
  }); }
  preparePlugins(ids: string[]) { return this.exclusive({ kind: 'plugins-download' }, async () => {
    if (!ids.length || ids.length > 512 || new Set(ids).size !== ids.length) throw new Error('Choose the current plugin updates.');
    const updates = ids.map(id => {
      const update = this.value.plugins.find(item => item.id === id);
      if (!update) throw new Error('Check for the current plugin updates first.');
      return update;
    });
    this.reviews.clear(); this.batch = undefined; this.value.pluginReview = undefined; this.value.pluginBatchReview = undefined;
    for (const update of updates) { this.signal.throwIfAborted(); await this.current(update); }
    const groups = groupPluginUpdates(updates), downloaded = new Set<string>();
    const items: PluginUpdateReview[] = [];
    this.value.pluginProgress = updates.map(update => ({ id: update.id, status: 'queued', bytes: 0, total: update.bytes }));
    this.value.activity = { kind: 'plugins-download', completed: 0, total: groups.length }; this.publish();
    for (const update of updates) {
      items.push(await this.downloadPlugin(update));
      downloaded.add(update.id);
      this.value.activity = { kind: 'plugins-download', completed: groups.filter(group => group.every(item => downloaded.has(item.id))).length, total: groups.length }; this.publish();
    }
    for (const item of items) { this.signal.throwIfAborted(); await this.current(item.update); }
    const batch = { id: randomUUID(), items };
    this.batch = batch; this.value.pluginBatchReview = batch; this.publish(); return structuredClone(batch);
  }); }
  applyPlugins(id: string) { return this.exclusive({ kind: 'plugins-apply' }, async () => {
    const batch = this.batch;
    if (!batch || batch.id !== id) throw new Error('Download and review the current plugin updates first.');
    const groups = new Map<string, { items: PluginUpdateReview[]; library: PluginLibraryState }>();
    for (const item of batch.items) {
      const library = await this.current(item.update), key = JSON.stringify([item.update.host, item.update.hostId]);
      const group = groups.get(key) ?? { items: [], library };
      group.items.push(item); groups.set(key, group);
    }
    let completed = 0;
    for (const { items, library } of groups.values()) {
      try {
        this.signal.throwIfAborted();
        if (this.batch?.id !== id) throw new Error('The plugin connection changed. Check for updates again.');
        const first = items[0]!;
        for (const item of items) if (item.update.host === 'desktop' && item.manifest.contributes.themes?.length) await this.options.updateTheme?.(item.update.current, item.reference);
        if (items.some(item => item.update.selected)) {
          const packages = library.state.active.packages.map(before => {
            const review = items.find(item => item.update.selected && samePlugin(item.update.current, before.package));
            if (!review) return before;
            return this.updatedSelection(before, review);
          });
          await this.requestSelection({ kind: 'select', expectedGeneration: first.update.generation, packages }, first.update.host, first.update.hostId, items.length === 1 ? first.manifest.name : 'Plugin updates');
        }
        completed++;
        const applied = new Set(items.map(item => item.update.id));
        this.value.plugins = this.value.plugins.filter(update => !items.some(item => update.host === item.update.host && update.hostId === item.update.hostId && samePlugin(update.current, item.update.current)));
        batch.items = batch.items.filter(item => !applied.has(item.update.id));
        if (this.batch?.id === id) this.value.pluginBatchReview = structuredClone(batch);
        this.publish();
      } catch (error) {
        if (completed) throw new Error('Some plugin updates were requested. Check Plugins for progress before retrying the remaining updates. ' + (error instanceof Error ? error.message : 'The next host could not update.'));
        throw error;
      }
    }
    this.batch = undefined; this.value.pluginBatchReview = undefined; return this.publish();
  }).then(() => this.state()); }
  applyPlugin(id: string) { return this.exclusive({ kind: 'plugin-apply', id }, async () => {
    const review = this.reviews.get(id); if (!review) throw new Error('Download and review this plugin update first.');
    const library = await this.current(review.update);
    if (review.update.host === 'desktop' && review.manifest.contributes.themes?.length) await this.options.updateTheme?.(review.update.current, review.reference);
    if (review.update.selected) {
      const before = library.state.active.packages.find(item => samePlugin(item.package, review.update.current))!;
      const next = this.updatedSelection(before, review);
      await this.requestSelection({ kind: 'select', expectedGeneration: review.update.generation, packages: library.state.active.packages.map(item => samePlugin(item.package, before.package) ? next : item) }, review.update.host, review.update.hostId, review.manifest.name);
    }
    this.reviews.delete(id); this.value.pluginReview = undefined; this.value.plugins = this.value.plugins.filter(item => item.host !== review.update.host || item.hostId !== review.update.hostId || item.current.id !== review.update.current.id); return this.publish();
  }).then(() => this.state()); }
}
