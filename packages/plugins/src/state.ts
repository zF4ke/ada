import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { PluginBinding, PluginPendingChange, PluginPreparedBuild, PluginRef, PluginSelection, PluginState, RuntimePluginSelection } from '../../protocol/src/plugins.ts';
import { atomicJson, optionalJson, withFileLock } from './files.ts';
import { canonical, plainObject, samePlugin, validDigest } from './identity.ts';

function validRefs(value: unknown): asserts value is PluginRef[] {
  if (!Array.isArray(value) || value.length > 4096 || value.some(item => !plainObject(item) || typeof item.id !== 'string' || typeof item.version !== 'string' || !validDigest(item.digest)) || new Set(value.map(item => item.digest)).size !== value.length) throw new Error('Invalid retained plugin inventory identities.');
}

function validSelection(value: RuntimePluginSelection) {
  if (!plainObject(value) || value.format !== 1 || !Number.isSafeInteger(value.generation) || value.generation < 0 || !validDigest(value.releaseDigest) || value.buildCompositionDigest !== null && !validDigest(value.buildCompositionDigest) || !Array.isArray(value.packages)) throw new Error('Invalid plugin selection state.');
  const ids = new Set<string>();
  if (value.uninstalled !== undefined) validRefs(value.uninstalled);
  if (value.uninstalled?.some(reference => value.packages.some(item => plainObject(item) && plainObject(item.package) && samePlugin(item.package as PluginRef, reference)))) throw new Error('An installed selection cannot also be marked uninstalled.');
  for (const item of value.packages) if (!plainObject(item) || !plainObject(item.package) || typeof item.package.id !== 'string' || typeof item.package.version !== 'string' || !validDigest(item.package.digest) || typeof item.enabled !== 'boolean' || !Array.isArray(item.grants) || item.grants.some(grant => typeof grant !== 'string') || !Number.isSafeInteger(item.grantRevision) || item.grantRevision < 0 || ids.has(item.package.id)) throw new Error('Invalid retained plugin package selection.'); else ids.add(item.package.id);
}

/** The exact selection published by a successful pending-composition commit. */
export function committedPluginSelection(active: RuntimePluginSelection, pending: PluginPendingChange, target: Pick<RuntimePluginSelection, 'releaseDigest' | 'buildCompositionDigest'>, updatedAt: string): RuntimePluginSelection {
  const uninstalled = [...active.uninstalled ?? [], ...pending.removals ?? []].filter((item, index, all) => all.findIndex(other => samePlugin(item, other)) === index && !pending.desired.some(selected => samePlugin(selected.package, item)));
  return { format: 1, generation: active.generation + 1, ...target, packages: structuredClone(pending.desired), ...(uninstalled.length ? { uninstalled: structuredClone(uninstalled) } : {}), updatedAt };
}

export class PluginSelections {
  readonly root: string; private listeners = new Set<(state: PluginState) => void>();
  constructor(directory: string, private readonly initialReleaseDigest: string, namespace: 'plugins' | 'desktop-plugins' = 'plugins') { if (!validDigest(initialReleaseDigest)) throw new Error('An exact base release digest is required.'); this.root = resolve(directory, namespace); }
  async read(): Promise<PluginState> {
    const value = await optionalJson<PluginState>(join(this.root, 'selection.json'));
    if (!value) return { format: 1, active: { format: 1, generation: 0, releaseDigest: this.initialReleaseDigest, buildCompositionDigest: null, packages: [], updatedAt: new Date(0).toISOString() }, previous: null, pending: null };
    if (value.format !== 1) throw new Error('Unsupported plugin state.'); validSelection(value.active); if (value.previous) validSelection(value.previous);
    if (value.pending && (!Array.isArray(value.pending.desired) || !Number.isSafeInteger(value.pending.expectedGeneration) || !['runtime', 'build'].includes(value.pending.kind) || !['preparing', 'ready', 'blocked'].includes(value.pending.status))) throw new Error('Invalid pending plugin composition.');
    if (value.pending?.removals !== undefined) { validRefs(value.pending.removals); if (value.pending.removals.some(reference => value.pending!.desired.some(item => samePlugin(item.package, reference)))) throw new Error('An uninstalled package cannot remain in the pending selection.'); } return value;
  }
  subscribe(listener: (state: PluginState) => void) { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; }
  async initializeIfAbsent(packages: PluginSelection[], buildCompositionDigest: string | null = null) {
    return withFileLock(join(this.root, 'selection.lock'), async () => {
      if (await optionalJson(join(this.root, 'selection.json'))) return this.read();
      const state = await this.read(); state.active = { ...state.active, generation: 1, buildCompositionDigest, packages: structuredClone(packages), updatedAt: new Date().toISOString() }; validSelection(state.active);
      await atomicJson(join(this.root, 'selection.json'), state); return state;
    });
  }
  private async mutate(expectedGeneration: number, update: (state: PluginState) => PluginState | Promise<PluginState>) {
    return withFileLock(join(this.root, 'selection.lock'), async () => {
      const current = await this.read(); if (current.active.generation !== expectedGeneration) throw new Error('Plugin selection changed. Refresh before continuing.');
      const next = await update(structuredClone(current)); validSelection(next.active); await atomicJson(join(this.root, 'selection.json'), next);
      for (const listener of this.listeners) { try { listener(structuredClone(next)); } catch { /* A notification cannot undo a durable selection. */ } } return next;
    });
  }
  async prepare(expectedGeneration: number, desired: PluginSelection[], kind: PluginPendingChange['kind'], removals: PluginRef[] = []) {
    validRefs(removals);
    return this.mutate(expectedGeneration, state => {
      if (state.pending) throw new Error('Another plugin composition is already pending.');
      const next = structuredClone(desired);
      for (const item of next) {
        const prior = state.active.packages.find(prior => prior.package.id === item.package.id);
        const grantsChanged = !prior || canonical([...prior.grants].sort()) !== canonical([...item.grants].sort());
        const required = prior ? prior.grantRevision + Number(grantsChanged) : 1;
        if (item.grantRevision !== required) throw new Error(`Plugin ${item.package.id} grant revision must be ${required}.`);
      }
      validSelection({ ...state.active, packages: next });
      if (removals.some(reference => next.some(item => samePlugin(item.package, reference)))) throw new Error('An uninstalled package cannot remain in the pending selection.');
      state.pending = { id: randomUUID(), expectedGeneration, desired: next, ...(removals.length ? { removals: structuredClone(removals) } : {}), kind, status: 'preparing', createdAt: new Date().toISOString() }; return state;
    });
  }
  async block(expectedGeneration: number, pendingId: string, error: string) { return this.mutate(expectedGeneration, state => { if (state.pending?.id !== pendingId) throw new Error('Pending composition changed.'); state.pending.status = 'blocked'; state.pending.error = error.slice(0, 4000); return state; }); }
  async updatePending(expectedGeneration: number, pendingId: string, desired: PluginSelection[]) {
    return this.mutate(expectedGeneration, state => {
      if (state.pending?.id !== pendingId || state.pending.kind !== 'build' || state.pending.status !== 'preparing' || state.pending.cancellationRequested) throw new Error('The pending build changed before retaining legacy patches.');
      const next = structuredClone(desired);
      for (const item of next) {
        const prior = state.active.packages.find(prior => prior.package.id === item.package.id), changed = !prior || canonical([...prior.grants].sort()) !== canonical([...item.grants].sort());
        if (item.grantRevision !== (prior ? prior.grantRevision + Number(changed) : 1)) throw new Error('Retained patch grant revisions do not match the active selection.');
      }
      if (state.pending.removals?.some(reference => next.some(item => samePlugin(item.package, reference)))) throw new Error('Retained source patches cannot erase a pending uninstall intent.');
      validSelection({ ...state.active, packages: next }); state.pending.desired = next; return state;
    });
  }
  async ready(expectedGeneration: number, pendingId: string, prepared: PluginPreparedBuild) {
    if (!validDigest(prepared.release.hash) || !validDigest(prepared.compositionDigest) || !prepared.packagePath || !['plugins', 'desktop-plugins'].includes(prepared.namespace)) throw new Error('Invalid prepared plugin build descriptor.');
    return this.mutate(expectedGeneration, state => { if (state.pending?.id !== pendingId || state.pending.status !== 'preparing' || state.pending.kind !== 'build' || state.pending.cancellationRequested) throw new Error('The pending composition is not preparing a build.'); state.pending.status = 'ready'; state.pending.prepared = structuredClone(prepared); return state; });
  }
  async requestCancellation(expectedGeneration: number, pendingId: string) { return this.mutate(expectedGeneration, state => {
    if (state.pending?.id !== pendingId) throw new Error('The pending plugin change changed before cancellation.');
    state.pending.cancellationRequested = true; return state;
  }); }
  async cancel(expectedGeneration: number, pendingId?: string) { return this.mutate(expectedGeneration, state => {
    if (pendingId !== undefined && state.pending?.id !== pendingId) throw new Error('The pending plugin change changed before cancellation.');
    state.pending = null; return state;
  }); }
  /** Publish release and package selection in one CAS record after the existing release handoff verifies readiness. */
  async commit(expectedGeneration: number, pendingId: string, target: { releaseDigest: string; buildCompositionDigest: string | null }, expectedState?: PluginState) {
    return this.mutate(expectedGeneration, state => {
      if (expectedState && canonical(state) !== canonical(expectedState)) throw new Error('Plugin state changed before release adoption.');
      const pending = state.pending; if (!pending || pending.id !== pendingId || !['preparing', 'ready'].includes(pending.status) || pending.cancellationRequested) throw new Error('Plugin composition is not ready for adoption.');
      if (pending.kind === 'runtime' && (target.releaseDigest !== state.active.releaseDigest || target.buildCompositionDigest !== state.active.buildCompositionDigest)) throw new Error('A runtime-only change cannot replace its compatible base release.');
      state.previous = state.active; state.active = committedPluginSelection(state.active, pending, target, new Date().toISOString()); state.pending = null; return state;
    });
  }
  async markInstalled(reference: PluginRef) {
    validRefs([reference]);
    return withFileLock(join(this.root, 'selection.lock'), async () => {
      const state = await this.read(); if (state.pending?.removals?.some(item => samePlugin(item, reference))) throw new Error('Cancel the pending uninstall before reinstalling this package.');
      if (!state.active.uninstalled?.some(item => samePlugin(item, reference))) return state;
      state.active.uninstalled = state.active.uninstalled.filter(item => !samePlugin(item, reference));
      if (!state.active.uninstalled.length) delete state.active.uninstalled;
      await atomicJson(join(this.root, 'selection.json'), state); return state;
    });
  }
  async restore(expectedGeneration: number, releaseDigest: string) {
    return this.mutate(expectedGeneration, state => {
      if (!state.previous || state.previous.releaseDigest !== releaseDigest) throw new Error('Previous package selection does not match the restored release.');
      const prior = state.active; state.active = { ...state.previous, generation: prior.generation + 1, updatedAt: new Date().toISOString() }; state.previous = prior; state.pending = null; return state;
    });
  }
  async restoreExact(previous: RuntimePluginSelection, expectedGeneration: number, pendingId?: string) {
    validSelection(previous);
    return this.mutate(expectedGeneration, state => {
      if (pendingId !== undefined && state.pending?.id !== pendingId) throw new Error('Pending composition changed before rollback.');
      state.previous = state.active; state.active = { ...structuredClone(previous), generation: state.active.generation + 1, updatedAt: new Date().toISOString() }; state.pending = null; return state;
    });
  }
  async restoreIfExact(expected: PluginState, previous: RuntimePluginSelection) {
    validSelection(previous);
    return this.mutate(expected.active.generation, state => {
      if (canonical(state) !== canonical(expected)) throw new Error('Plugin state changed before rollback. Preserve the newer owner selection.');
      state.previous = state.active; state.active = { ...structuredClone(previous), generation: state.active.generation + 1, updatedAt: new Date().toISOString() }; state.pending = null; return state;
    });
  }
  async removeIfExact(expected: PluginState) {
    await withFileLock(join(this.root, 'selection.lock'), async () => {
      const state = await this.read(); if (canonical(state) !== canonical(expected)) throw new Error('Plugin state changed before namespace rollback. Preserve the newer owner selection.');
      await rm(join(this.root, 'selection.json'));
    });
  }
  async rebindRelease(expectedGeneration: number, target: { releaseDigest: string; buildCompositionDigest: string | null }, expectedState?: PluginState) {
    return this.mutate(expectedGeneration, state => {
      if (expectedState && canonical(state) !== canonical(expectedState)) throw new Error('Plugin state changed before release rebinding.');
      if (state.pending) throw new Error('A pending plugin composition must finish before rebinding its release.');
      state.previous = state.active;
      state.active = { ...state.active, ...target, generation: state.active.generation + 1, updatedAt: new Date().toISOString() }; return state;
    });
  }
  async requireBinding(binding: PluginBinding, grants: string[], cleanup = false) {
    const state = await this.read(), item = state.active.packages.find(item => samePlugin(item.package, binding.package));
    // Revocation is durable before cleanup starts. Only disconnect is admitted under a retained old binding.
    if (cleanup) {
      const retained = [...state.active.packages, ...state.previous?.packages ?? []].some(item => samePlugin(item.package, binding.package));
      if (!retained) throw new Error('Cleanup package is no longer retained.'); return;
    }
    if (state.active.generation !== binding.generation || state.active.releaseDigest !== binding.releaseDigest || !item?.enabled || item.grantRevision !== binding.grantRevision || grants.some(grant => !item.grants.includes(grant))) throw new Error('Plugin binding or grants were revoked.');
    if (state.pending) {
      const desired = state.pending.desired.find(item => samePlugin(item.package, binding.package));
      if (!desired?.enabled || desired.grantRevision !== binding.grantRevision || grants.some(grant => !desired.grants.includes(grant))) throw new Error('Plugin binding was revoked by a pending selection change.');
    }
  }
  async protectedPackages(): Promise<PluginRef[]> { const state = await this.read(); return [...[...state.active.packages, ...state.previous?.packages ?? [], ...state.pending?.desired ?? []].map(item => item.package), ...state.active.uninstalled ?? [], ...state.previous?.uninstalled ?? [], ...state.pending?.removals ?? []]; }
}
