import { pluginCleanupProtection } from '../../../../packages/plugins/src/cleanup.ts';
import { readFile } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import type { BuildComposition, PluginInstalled, PluginLibraryState, PluginManagementCommand, PluginOwnerActionContext, PluginPendingChange, PluginProgress, PluginRef, PluginResolution, PluginSelection, PluginState } from '../../../../packages/protocol/src/plugins.ts';
import { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../../../../packages/plugins/src/state.ts';
import { canonical, digest, packagePath, plainObject, samePlugin, validDigest } from '../../../../packages/plugins/src/identity.ts';
import { resolvePlugins, verifyBuildComposition } from '../../../../packages/plugins/src/resolution.ts';
import type { PluginRuntime } from './runtime.ts';
import { compareVersions } from '../../../../packages/plugins/src/semver.ts';
import type { PluginInstallSource } from '../../../../packages/protocol/src/plugins.ts';
import type { PluginSubmission } from '../../../../packages/protocol/src/plugins.ts';
import { PluginJobs } from './jobs.ts';
import type { PluginAsset, PluginBinding, PluginSandboxView } from '../../../../packages/protocol/src/plugins.ts';
import { boundedFile, withFileLock } from '../../../../packages/plugins/src/files.ts';
import { requirePluginStateCompatibility } from './state-contract.ts';
import { planPluginDisable } from '../../../../packages/plugins/src/dependents.ts';

export type PluginBuildPreparation = (plan: PluginResolution, pending: PluginPendingChange, snapshot: PluginState, signal: AbortSignal, progress: (value: PluginProgress) => void, context?: { taskId?: string; stageOnly?: boolean; recordProcess?: (id: string) => Promise<void> }) => Promise<void>;
export type PluginManagerOptions = { packages: PluginPackages; selections: PluginSelections; runtime: PluginRuntime; adaVersion: string;
  host: PluginLibraryState['host']; buildCompositionDigest?: string | null; buildComposition?: BuildComposition; availableCompiledRefs?: PluginRef[]; reservedToolNames?: readonly string[]; prepareBuild?: PluginBuildPreparation; onRuntimeSelection?: () => Promise<void>; retainedPackages?: () => Promise<PluginRef[]> };
export class PluginManager {
  private readonly operations = new Map<string, PluginProgress>();
  private readonly retiredVersions = new Map<string, string>();
  private readonly unsubscribe: () => void;
  private readonly jobs: PluginJobs;
  private recoveryReason?: string;
  private readonly selecting = new Map<string, { controller: AbortController; done: Promise<void> }>();
  constructor(private readonly options: PluginManagerOptions) {
    this.jobs = new PluginJobs(join(options.selections.root, 'jobs'), (command, context) => this.manage(command, context), async record => { const state = await options.selections.read(); if (state.pending?.status === 'preparing' && state.pending.id === record.pendingId) await options.selections.block(state.active.generation, state.pending.id, 'Plugin preparation was interrupted. Retained inputs and candidate evidence are available for repair.'); });
    this.unsubscribe = options.packages.subscribeProgress(this.progress);
  }
  progress = (value: PluginProgress) => { this.jobs.progress(value); if (value.phase === 'complete' || value.phase === 'failed') { this.operations.delete(value.id); return; } this.operations.set(value.id, value); while (this.operations.size > 32) this.operations.delete(this.operations.keys().next().value!); };
  async initialize() { await this.jobs.recover(); }
  async close() { this.unsubscribe(); await this.jobs.close(); }
  async suspend() { await this.jobs.suspend(); }
  resume() { this.jobs.resume(); }
  setRecovery(reason?: string) { this.recoveryReason = reason; }
  async submit(command: Extract<PluginManagementCommand, { kind: 'install' | 'update' | 'select' | 'uninstall' }>, context: PluginOwnerActionContext): Promise<PluginSubmission> { const operationId = await this.jobs.submit(command, context); return { operationId, library: await this.library() }; }
  async library(): Promise<PluginLibraryState> {
    await this.removeSuperseded();
    const state = await this.options.selections.read(), installed = await this.inventory(state);
    const errors = this.options.packages.errors.map(error => ({ ...error, reference: state.active.packages.find(item => item.package.digest === error.digest)?.package }));
    return { state, installed, ...(this.recoveryReason ? { recovery: { dispatchSuspended: true, reason: this.recoveryReason } as const } : {}), jobs: await this.jobs.list(), errors, progress: [...this.operations.values()], host: this.options.host,
      trust: 'Executable plugins run with your Windows account authority. Plugin processes are not an OS sandbox.' };
  }
  private async removeSuperseded() {
    await withFileLock(join(this.options.selections.root, 'selection.lock'), async () => {
      const state = await this.options.selections.read(), installed = await this.options.packages.list(true);
      const protection = await pluginCleanupProtection(dirname(this.options.selections.root), basename(this.options.selections.root) === 'desktop-plugins' ? 'desktop-plugins' : 'plugins');
      if (protection.blocked) return;
      const protectedRefs = [...state.active.packages, ...state.pending?.desired ?? []].map(item => item.package);
      let retained: PluginRef[];
      try { retained = await this.options.retainedPackages?.() ?? []; }
      catch { return; }
      protectedRefs.push(...protection.packages, ...retained);
      for (const item of installed) {
        if (item.integrity === 'invalid' || protectedRefs.some(reference => samePlugin(reference, item.reference))) continue;
        const replacement = installed.find(next => next.reference.id === item.reference.id && next.integrity !== 'invalid' && compareVersions(next.reference.version, item.reference.version) > 0);
        const retiredVersion = this.retiredVersions.get(item.reference.id);
        if (replacement || retiredVersion !== undefined && compareVersions(item.reference.version, retiredVersion) <= 0) {
          if (replacement) { try { await this.options.packages.inspect(replacement.reference); } catch { continue; } }
          await this.options.packages.remove(item.reference, protectedRefs);
        }
      }
    });
  }
  private async inventory(state: PluginState) {
    return (await this.options.packages.list(true)).filter(item => state.active.packages.some(selected => samePlugin(selected.package, item.reference)) || !item.receipt.removedAt && !state.active.uninstalled?.some(reference => samePlugin(reference, item.reference)));
  }
  async select(expectedGeneration: number, desired: PluginSelection[], signal: AbortSignal, context?: { taskId?: string; stageOnly?: boolean; recordProcess?: (id: string) => Promise<void> }, removals: PluginRef[] = []) {
    signal.throwIfAborted(); const current = await this.options.selections.read(), installed = await this.inventory(current);
    if (current.active.generation !== expectedGeneration) throw new Error('Plugin selection changed. Refresh before continuing.');
    const plan = resolvePlugins(desired, installed, this.options.adaVersion, this.options.availableCompiledRefs, this.options.reservedToolNames);
    for (const item of plan.packages) await this.options.packages.inspect(item.reference);
    const compatibleState = async () => { for (const item of plan.packages) await requirePluginStateCompatibility(dirname(this.options.selections.root), basename(this.options.selections.root) === 'desktop-plugins' ? 'desktop-plugins' : 'plugins', item.manifest); };
    await compatibleState();
    if (plan.packages.some(item => !item.manifest.hosts.includes(this.options.host.kind))) throw new Error('An enabled plugin does not support this host placement.');
    const sealed = this.options.buildComposition && verifyBuildComposition(this.options.buildComposition);
    const trusted = sealed?.digest === current.active.buildCompositionDigest ? sealed : undefined;
    const patchRefs = (selection: PluginSelection[]) => selection.filter(item => item.enabled && (installed.find(record => samePlugin(record.reference, item.package))?.manifest.contributes.patches?.length || trusted?.patches.some(patch => samePlugin(patch.package, item.package)))).map(item => item.package).sort((a, b) => a.id < b.id ? -1 : 1);
    const patchChange = canonical(patchRefs(current.active.packages)) !== canonical(patchRefs(desired));
    const unknownRemoval = !trusted && current.active.packages.some(item => item.enabled && !installed.some(record => samePlugin(record.reference, item.package)) && !desired.some(next => next.enabled && samePlugin(next.package, item.package)));
    const needsCompile = plan.packages.some(record => Boolean(record.manifest.entries?.desktop || record.manifest.contributes.views?.some(view => view.kind === 'compiled')) && !this.options.availableCompiledRefs?.some(reference => samePlugin(reference, record.reference)));
    const kind = patchChange || needsCompile || unknownRemoval ? 'build' : 'runtime';
    const snapshot = await this.options.selections.prepare(expectedGeneration, desired, kind, removals), pending = snapshot.pending!;
    const controller = new AbortController(); signal = AbortSignal.any([signal, controller.signal]);
    let settled!: () => void; const done = new Promise<void>(resolve => { settled = resolve; }); this.selecting.set(pending.id, { controller, done });
    try {
      await this.jobs.bindPending(pending.id);
      const retained = await this.options.selections.read(); if (retained.pending?.id !== pending.id || retained.pending.cancellationRequested) throw new Error('The pending plugin change was cancelled.');
      signal.throwIfAborted();
      // The pending CAS record revokes removed/grant-changed bindings before any asynchronous process cleanup.
      const revoked = current.active.packages.filter(item => item.enabled && !desired.some(next => samePlugin(next.package, item.package) && next.enabled && next.grantRevision === item.grantRevision));
      for (const item of revoked) {
        this.progress({ id: pending.id, phase: 'stopping', packageId: item.package.id, at: new Date().toISOString() });
        if (!await this.options.runtime.stopPackage(item.package)) throw new Error(`Plugin ${item.package.id} process cleanup is unconfirmed.`);
      }
      signal.throwIfAborted();
      await compatibleState();
      if (kind === 'build') {
        if (!this.options.prepareBuild) throw new Error('This plugin selection requires a staged personal-release build. The build coordinator is unavailable.');
        await this.options.prepareBuild({ ...plan, requiresBuild: true }, pending, snapshot, signal, this.progress, context);
        // Only the release handoff coordinator may commit a build selection after verified startup.
        return this.library();
      }
      await this.options.selections.commit(expectedGeneration, pending.id, { releaseDigest: current.active.releaseDigest, buildCompositionDigest: current.active.buildCompositionDigest });
      await this.options.onRuntimeSelection?.();
      return this.library();
    } catch (error) {
      const latest = await this.options.selections.read(); if (latest.active.generation === expectedGeneration && latest.pending?.id === pending.id) await this.options.selections.block(expectedGeneration, pending.id, error instanceof Error ? error.message : 'Plugin change failed.'); throw error;
    } finally { this.operations.delete(pending.id); this.selecting.delete(pending.id); settled(); }
  }
  async manage(command: PluginManagementCommand, context: PluginOwnerActionContext): Promise<unknown> {
    const { signal, authorize } = context;
    if (!await authorize()) throw new Error('Plugin management requires owner authorization.'); signal.throwIfAborted();
    if (command.kind === 'install') { const item = await this.options.packages.acquire(command.source, signal); if (!item.manifest.hosts.includes(this.options.host.kind)) throw new Error(`This package runs in ${item.manifest.hosts.map(host => host === 'server' ? 'Ada server' : 'Desktop app').join(' and ')}. Install it there.`); await this.options.selections.markInstalled(item.reference); return this.library(); }
    if (command.kind === 'select') return this.select(command.expectedGeneration, command.packages, signal, context);
    if (command.kind === 'dismiss-job') { await this.jobs.dismiss(command.jobId); return this.library(); }
    if (command.kind === 'cancel-job') {
      const job = await this.jobs.inspectJob(command.jobId), state = await this.options.selections.read();
      if (!['accepted', 'running'].includes(job.status)) return this.library();
      if (job.pendingId && state.pending?.id === job.pendingId) await this.options.selections.requestCancellation(state.active.generation, job.pendingId);
      await this.jobs.cancelJob(command.jobId); return this.library();
    }
    if (command.kind === 'cancel-pending') {
      if (typeof command.pendingId !== 'string' || !command.pendingId) throw new Error('An exact pending plugin change identity is required.');
      await this.options.selections.requestCancellation(command.expectedGeneration, command.pendingId);
      const selection = this.selecting.get(command.pendingId); selection?.controller.abort();
      await this.jobs.cancelPending(command.pendingId); await selection?.done;
      await this.options.selections.cancel(command.expectedGeneration, command.pendingId); return this.library();
    }
    if (command.kind === 'action') {
      return this.options.runtime.action(command.binding, command.action, command.arguments, { commandId: command.commandId, owner: true, expectedStateRevision: command.expectedStateRevision, signal, authorize });
    }
    if (command.kind === 'update') {
      const current = await this.options.selections.read(); if (current.active.generation !== command.expectedGeneration) throw new Error('Plugin selection changed.');
      const installed = await this.options.packages.inspect(command.package); let source: PluginInstallSource | undefined = command.source;
      if (!source) {
        const origin = installed.receipt.origin;
        if (origin.kind === 'catalog') {
          const catalog = await this.catalog(origin.catalog, signal), latest = catalog.packages.filter(item => item.id === installed.reference.id).sort((a, b) => compareVersions(b.version, a.version))[0];
          if (!latest) throw new Error('Plugin update is not present in its catalog.'); source = { kind: 'catalog', catalog: origin.catalog, id: latest.id, version: latest.version };
        } else if (origin.kind === 'git') source = { kind: 'git', url: origin.url, ref: origin.selector ?? origin.commit, ...(origin.subdirectory ? { subdirectory: origin.subdirectory } : {}) };
        else if (origin.kind === 'local') source = { kind: 'local', path: origin.path };
        else if (origin.kind === 'archive' && origin.path) source = { kind: 'archive', path: origin.path };
        else throw new Error('Choose an immutable Git commit or package source for this update.');
      }
      const replacement = await this.options.packages.acquire(source, signal);
      if (replacement.reference.id !== installed.reference.id || compareVersions(replacement.reference.version, installed.reference.version) <= 0) throw new Error('An update must retain the plugin ID and increase its version.');
      await this.options.selections.markInstalled(replacement.reference);
      const desired = current.active.packages.map(item => {
        if (!samePlugin(item.package, installed.reference)) return item;
        const grants = item.grants.filter(grant => replacement.manifest.grants.includes(grant));
        return { ...item, package: replacement.reference, grants, grantRevision: item.grantRevision + Number(canonical([...grants].sort()) !== canonical([...item.grants].sort())) };
      });
      if (desired.some(item => samePlugin(item.package, replacement.reference))) return this.select(command.expectedGeneration, desired, signal, context);
      return this.library();
    }
    const state = await this.options.selections.read(); if (state.active.generation !== command.expectedGeneration) throw new Error('Plugin selection changed.');
    if (command.disableDependents !== undefined && typeof command.disableDependents !== 'boolean') throw new Error('Dependent package disabling must be explicitly confirmed.');
    if (state.active.uninstalled?.some(item => samePlugin(item, command.package))) return this.library();
    const installed = await this.inventory(state);
    if (!installed.some(item => samePlugin(item.reference, command.package)) && !state.active.packages.some(item => samePlugin(item.package, command.package))) throw new Error('The exact package is not installed.');
    const desired = command.disableDependents === true ? planPluginDisable(state.active.packages, installed, command.package.id).packages : state.active.packages;
    return this.select(command.expectedGeneration, desired.filter(item => !samePlugin(item.package, command.package)), signal, context, [command.package]);
  }
  catalog(url: string, signal = new AbortController().signal) { return this.options.packages.catalog(url, signal); }
  archive(reference: PluginRef) { return this.options.packages.export(reference); }
  inspectPackage(reference: PluginRef) { return this.options.packages.metadata(reference); }
  async asset(reference: PluginRef, relativePath: string): Promise<PluginAsset> {
    const path = packagePath(relativePath), installed = await this.options.packages.inspect(reference), entry = installed.manifest.files.find(file => file.path === path);
    if (!entry || entry.bytes > 256 * 1024) throw new Error('Package icons must be inventoried images of at most 256 KiB.');
    const bytes = await boundedFile(join(installed.path, path), 256 * 1024);
    if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256) throw new Error('Package icon integrity changed.');
    let mediaType: PluginAsset['mediaType'];
    if (/\.png$/i.test(path) && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) mediaType = 'image/png';
    else if (/\.webp$/i.test(path) && bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP') mediaType = 'image/webp';
    else if (/\.gif$/i.test(path) && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())) mediaType = 'image/gif';
    else if (/\.svg$/i.test(path) && Buffer.from(bytes.toString('utf8')).equals(bytes) && /^\s*(?:<\?xml[^>]*\?>\s*)?<svg\b/i.test(bytes.toString('utf8'))) mediaType = 'image/svg+xml';
    else throw new Error('Package icons must contain valid SVG, PNG, WebP or GIF image bytes.');
    return { mediaType, base64: bytes.toString('base64'), sha256: entry.sha256, bytes: bytes.length };
  }
  async view(binding: PluginBinding, viewId: string): Promise<PluginSandboxView> {
    await this.options.selections.requireBinding(binding, []); const installed = await this.options.packages.inspect(binding.package), view = installed.manifest.contributes.views?.find(view => view.id === viewId && view.kind === 'sandbox');
    if (!view) throw new Error('An enabled sandbox view with this identity is unavailable.');
    const entry = installed.manifest.files.find(file => file.path === view.path); if (!entry || entry.bytes > 2_000_000 || !/\.html?$/i.test(view.path)) throw new Error('Sandbox views require inventoried HTML of at most 2 MiB.');
    const bytes = await boundedFile(join(installed.path, view.path), 2_000_000), html = bytes.toString('utf8');
    if (bytes.length !== entry.bytes || digest(bytes) !== entry.sha256 || !Buffer.from(html).equals(bytes)) throw new Error('Sandbox view bytes failed verification.');
    if (/<(?:base|iframe|frame|object|embed)\b/i.test(html)) throw new Error('Sandbox views must be self-contained without nested frames or embedded objects.');
    for (const attribute of html.matchAll(/\b(?:src|href|action|formaction)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) {
      const target = (attribute[1] ?? attribute[2] ?? attribute[3] ?? '').trim(); if (target && !target.startsWith('#') && !target.startsWith('data:')) throw new Error('Sandbox view resources must use inline data or document fragments.');
    }
    if (/@import\b/i.test(html)) throw new Error('Sandbox view styles must be self-contained.');
    await this.options.selections.requireBinding(binding, []);
    return { title: view.title, html, actions: view.actions.filter(id => installed.manifest.contributes.actions?.some(action => action.id === id)) };
  }
  /** Generated bundled inventory uses the normal immutable store and manifest validator. It never imports executable entries. */
  async importBundled(root: string, signal: AbortSignal, options: { publish?: boolean; initialize?: boolean } = {}): Promise<PluginInstalled[]> {
    const inventory: unknown = JSON.parse(await readFile(join(root, 'builtin-inventory.json'), 'utf8'));
    if (!plainObject(inventory) || inventory.format !== 1 || !validDigest(inventory.releaseDigest) || !Array.isArray(inventory.packages) || inventory.packages.length > 256) throw new Error('Invalid bundled plugin inventory.');
    const result: PluginInstalled[] = [], defaults: PluginSelection[] = [];
    for (const entry of inventory.packages) {
      if (!plainObject(entry) || !validDigest(entry.digest)) throw new Error('Invalid bundled plugin identity.');
      const path = packagePath(entry.path), contents = await this.options.packages.inspectFolder(join(root, path));
      if (digest(canonical(contents.manifest)) !== entry.digest) throw new Error('Bundled plugin manifest identity changed.');
      if (!contents.manifest.hosts.includes(this.options.host.kind)) {
        if (options.publish !== false) {
          const prior = this.retiredVersions.get(contents.manifest.id);
          if (prior === undefined || compareVersions(contents.manifest.version, prior) > 0) this.retiredVersions.set(contents.manifest.id, contents.manifest.version);
        }
        continue;
      }
      const reference = { id: contents.manifest.id, version: contents.manifest.version, digest: entry.digest };
      if (entry.role !== undefined && entry.role !== 'compiled-only') throw new Error('Unknown bundled plugin build role.');
      const compiledOnly = this.options.buildComposition?.compiledInputs?.some(item => samePlugin(item, reference)) ?? false;
      if ((entry.role === 'compiled-only') !== compiledOnly) throw new Error('The bundled plugin role differs from the sealed composition.');
      const installed: PluginInstalled = options.publish === false ? { reference, manifest: contents.manifest, path: join(root, path), integrity: 'verified', receipt: { format: 1, package: reference, manifestDigest: entry.digest, origin: { kind: 'bundled', release: inventory.releaseDigest }, acquiredAt: new Date(0).toISOString() } }
        : await this.options.packages.publish(contents.manifest, contents.files, { kind: 'bundled', release: inventory.releaseDigest }, signal); result.push(installed);
      if (entry.role !== 'compiled-only' && this.options.host.kind === 'server' && installed.manifest.hosts.includes(this.options.host.kind) && (entry.defaultEnabled === true || entry.migrationDefault === true || installed.manifest.enabledByDefault === true)) defaults.push({ package: installed.reference, enabled: true, grants: installed.manifest.grants, grantRevision: 1 });
    }
    resolvePlugins(defaults, result, this.options.adaVersion, this.options.availableCompiledRefs, this.options.reservedToolNames);
    if (options.initialize !== false) await this.options.selections.initializeIfAbsent(defaults, this.options.buildCompositionDigest ?? null);
    if (options.publish !== false && this.retiredVersions.size) await this.removeSuperseded();
    return result;
  }
}
