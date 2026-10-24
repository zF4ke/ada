import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import type { PluginAction, PluginBinding, PluginExecution, PluginInstalled, PluginManifest, PluginOperationContext, PluginOwnerActionContext, PluginRef, PluginTool, PreparedPluginOperation } from '../../../../packages/protocol/src/plugins.ts';
import { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../../../../packages/plugins/src/state.ts';
import { canonical, plainObject, samePlugin } from '../../../../packages/plugins/src/identity.ts';
import { toolName } from '../../../../packages/plugins/src/resolution.ts';
import { validateSchemaInput } from '../../../../packages/plugins/src/manifest.ts';
import { PluginBrokers, type PluginBrokerScope } from './brokers.ts';
import { OwnedPluginPeer, type PluginPeer } from './peer.ts';
import { PluginOwnerActions } from './owner-actions.ts';
import { WindowsProcess } from '../work/process.ts';
import { PluginCallError, pluginFailureMessage, pluginAbortCode } from './errors.ts';
import { requirePluginStateCompatibility } from './state-contract.ts';

export type PluginContribution<T> = { package: PluginRef; binding: PluginBinding; contribution: T; path: string };
export type PluginRuntimeCatalog = {
  tools: { name: string; tool: PluginTool; binding: PluginBinding }[];
  guidance: PluginContribution<NonNullable<PluginManifest['contributes']['guidance']>[number]>[];
  settings: PluginContribution<NonNullable<PluginManifest['contributes']['settings']>[number]>[];
  views: PluginContribution<NonNullable<PluginManifest['contributes']['views']>[number]>[];
  themes: PluginContribution<NonNullable<PluginManifest['contributes']['themes']>[number]>[];
  skills: PluginContribution<NonNullable<PluginManifest['contributes']['skills']>[number]>[];
  hooks: PluginContribution<NonNullable<PluginManifest['contributes']['hooks']>[number]>[];
};
export type PluginRuntimeOptions = { directory: string; packages: PluginPackages; selections: PluginSelections; brokers?: PluginBrokers;
  peerFactory?: (installed: PluginInstalled, brokers: PluginBrokers) => PluginPeer; workerPath?: string; nodeExecutable?: string; activationMs?: number; callMs?: number; ownerActionMs?: number;
  executionReady?: (binding: PluginBinding) => Promise<boolean>; probeReleased?: (processId: string) => Promise<boolean>; suspended?: boolean; reservedToolNames?: readonly string[] };
type Session = { reference: PluginRef; binding: PluginBinding; peer: PluginPeer; activation: Promise<void>; taskId?: string };
type Running = { binding: PluginBinding; controller: AbortController; taskId?: string };
const stopped = (message: string, effect: boolean, released: boolean): PluginExecution => ({ outcome: effect ? 'uncertain' : 'cancelled', released, value: { error: message, ...(effect ? { effectMayHaveOccurred: true } : {}) } });
export class PluginRuntime {
  readonly brokers: PluginBrokers; private readonly ownerActions: PluginOwnerActions;
  private readonly sessions = new Map<string, Session>(); private readonly calls = new Set<Running>(); private readonly unsubscribe: () => void;
  private readonly closing = new Map<string, { session: Session; done: Promise<boolean> }>();
  private generation?: number;
  private suspended: boolean;
  constructor(private readonly options: PluginRuntimeOptions) {
    this.suspended = options.suspended ?? false;
    this.brokers = options.brokers ?? new PluginBrokers(options.directory, options.selections); this.ownerActions = new PluginOwnerActions(options.directory, basename(options.selections.root) === 'desktop-plugins' ? 'desktop-plugins' : 'plugins');
    this.unsubscribe = options.selections.subscribe(state => {
      if (this.generation !== undefined && this.generation !== state.active.generation) {
        for (const call of this.calls) if (call.binding.generation !== state.active.generation) call.controller.abort();
      }
      this.generation = state.active.generation;
    });
  }
  async catalog(includeSuspended = false): Promise<PluginRuntimeCatalog> {
    const state = await this.options.selections.read(), result: PluginRuntimeCatalog = { tools: [], guidance: [], settings: [], views: [], themes: [], skills: [], hooks: [] }; this.generation = state.active.generation;
    if (this.suspended && !includeSuspended) return result;
    const names = new Set<string>();
    for (const selection of state.active.packages.filter(item => item.enabled && (!state.pending || state.pending.desired.some(next => samePlugin(next.package, item.package) && next.enabled && next.grantRevision === item.grantRevision)))) {
      const installed = await this.options.packages.metadata(selection.package), binding: PluginBinding = { package: installed.reference, generation: state.active.generation, grantRevision: selection.grantRevision, releaseDigest: state.active.releaseDigest };
      if (installed.integrity === 'invalid') continue;
      for (const tool of installed.manifest.contributes.tools ?? []) {
        if (tool.grants.some(grant => !selection.grants.includes(grant))) continue;
        for (const name of [toolName(installed.reference.id, tool.id), ...tool.aliases ?? []]) { if (names.has(name) || this.options.reservedToolNames?.includes(name)) throw new Error('Active plugins claim the same or a reserved tool name.'); names.add(name); result.tools.push({ name, tool, binding: { ...binding, toolId: tool.id } }); }
      }
      for (const key of ['guidance', 'settings', 'views', 'themes', 'skills', 'hooks'] as const) {
        // Each list keeps its own contribution type; the loop only shares wrapping metadata.
        const contributions = installed.manifest.contributes[key] ?? [];
        for (const contribution of contributions) (result[key] as PluginContribution<typeof contribution>[]).push({ package: installed.reference, binding, contribution, path: installed.path });
      }
    }
    return result;
  }
  async guidance(names: readonly string[]): Promise<string> {
    const catalog = await this.catalog(), selected = new Set(catalog.tools.filter(item => names.includes(item.name)).map(item => item.binding.package.id + '/' + item.tool.id));
    const texts: string[] = [];
    for (const item of catalog.guidance) if (item.contribution.tools.some(tool => selected.has(item.package.id + '/' + tool))) texts.push(await readFile(join(item.path, item.contribution.path), 'utf8'));
    return texts.join('\n');
  }
  private async installed(binding: PluginBinding, grants: string[], cleanup = false) {
    if (!cleanup && this.suspended) throw new Error('Plugin execution is suspended until the release handoff completes.');
    if (!cleanup && this.options.executionReady && !await this.options.executionReady(binding)) throw new Error('Plugin execution is suspended until the release handoff completes.');
    await this.options.selections.requireBinding(binding, grants, cleanup); const installed = await this.options.packages.inspect(binding.package);
    if (!cleanup) await requirePluginStateCompatibility(this.options.directory, basename(this.options.selections.root) === 'desktop-plugins' ? 'desktop-plugins' : 'plugins', installed.manifest);
    return installed;
  }
  private scope(binding: PluginBinding, manifest: PluginManifest, context: PluginOperationContext | PluginOwnerActionContext, signal: AbortSignal, cleanup = false, action?: PluginAction): PluginBrokerScope {
    return { binding, manifest, signal, authorize: context.authorize, cleanup,
      ...('attemptId' in context ? { taskId: context.taskId, attemptId: context.attemptId } : { expectedStateRevision: context.expectedStateRevision }), actionPurpose: action?.purpose };
  }
  private async session(installed: PluginInstalled, binding: PluginBinding, scope: PluginBrokerScope, timeoutMs?: number) {
    const key = installed.reference.digest + ':' + binding.generation + ':' + (binding.processId ?? 'account');
    if (this.closing.has(key)) throw new Error('The prior plugin process cleanup is unconfirmed.');
    let session = this.sessions.get(key);
    if (!session) {
      const workerPath = this.options.workerPath ?? join(__dirname, 'plugin-worker.cjs');
      const peer = this.options.peerFactory?.(installed, this.brokers) ?? new OwnedPluginPeer(this.options.directory, installed.path, this.brokers, new WindowsProcess(join(dirname(workerPath), 'AdaJob.exe')), workerPath, binding.processId, this.options.nodeExecutable);
      session = { reference: installed.reference, binding, peer, activation: Promise.resolve(), taskId: scope.taskId }; this.sessions.set(key, session);
      session.activation = peer.request({ binding, method: 'activate', cleanup: scope.cleanup }, scope, Math.min(this.options.activationMs ?? 15000, timeoutMs ?? 15000)).then(() => undefined);
      void session.activation.catch(() => undefined);
    }
    await session.activation; return session;
  }
  private async invoke(binding: PluginBinding, handler: string, input: unknown, context: PluginOperationContext | PluginOwnerActionContext, options: { method?: 'invoke' | 'prepare' | 'recover'; cleanup?: boolean; action?: PluginAction; tool?: PluginTool; timeout?: number; phase?: PluginBrokerScope['phase'] } = {}) {
    const installed = await this.installed(binding, [], options.cleanup), controller = new AbortController(), signal = AbortSignal.any([controller.signal, context.signal]);
    const running = { binding, controller, ...('attemptId' in context ? { taskId: context.taskId } : {}) }; this.calls.add(running);
    try {
      if (!await context.authorize() || signal.aborted) throw new PluginCallError(signal.aborted ? pluginAbortCode(signal) : 'plugin_cancelled', 'Plugin invocation is no longer authorized.');
      const inputSchema = options.tool?.input ?? options.action?.input; if (inputSchema) this.brokers.rememberActionSecrets(inputSchema, input);
      const scope = this.scope(binding, installed.manifest, context, signal, options.cleanup, options.action); scope.phase = options.phase ?? (options.method === 'prepare' ? 'prepare' : options.method === 'recover' ? 'recover' : 'execute');
      scope.grants = options.tool?.grants ?? options.action?.grants; scope.effect = options.tool?.effect ?? options.action?.effect;
      const session = await this.session(installed, binding, scope, options.timeout);
      await this.options.selections.requireBinding(binding, [], options.cleanup); signal.throwIfAborted();
      return await session.peer.request({ binding, method: options.method ?? 'invoke', handler, input, ...('attemptId' in context ? { context: { taskId: context.taskId, attemptId: context.attemptId } } : {}), cleanup: options.cleanup }, scope, options.timeout ?? this.options.callMs ?? 60000);
    } finally { this.calls.delete(running); }
  }
  async prepare(name: string, args: Record<string, unknown>, context: PluginOperationContext): Promise<PreparedPluginOperation> {
    const entry = (await this.catalog()).tools.find(item => item.name === name); if (!entry) throw new Error('Plugin tool is unavailable.'); entry.binding = { ...entry.binding, processId: randomUUID() };
    await this.installed(entry.binding, entry.tool.grants); validateSchemaInput(entry.tool.input, args);
    let resources = structuredClone(entry.tool.resources);
    if (entry.tool.prepare) {
      try {
        const value = await this.invoke(entry.binding, entry.tool.prepare, args, context, { method: 'prepare', tool: entry.tool });
        if (!plainObject(value) || !Array.isArray(value.resources) || value.resources.length > 128 || value.resources.some(resource => !plainObject(resource) || typeof resource.key !== 'string' || resource.key.length > 512 || !['read', 'write'].includes(String(resource.mode)))) throw new Error('Plugin returned invalid prepared resources.');
        resources = [...resources, ...value.resources as typeof resources];
      } catch (error) { const released = await this.stopBinding(entry.binding); throw new PluginCallError(error instanceof PluginCallError ? error.code : 'plugin_failed', pluginFailureMessage(error, value => this.brokers.redact(value)) + (released ? '' : ' Plugin process cleanup is unconfirmed.')); }
    }
    return { binding: entry.binding, tool: entry.tool, arguments: structuredClone(args), resources };
  }
  async execute(operation: PreparedPluginOperation, context: PluginOperationContext): Promise<PluginExecution> {
    const installed = await this.installed(operation.binding, operation.tool.grants), declared = installed.manifest.contributes.tools?.find(tool => tool.id === operation.tool.id);
    if (!declared || canonical(declared) !== canonical(operation.tool)) throw new Error('Admitted plugin tool descriptor changed.');
    validateSchemaInput(declared.input, operation.arguments); let sent = false, result: PluginExecution;
    try {
      if (!await context.authorize()) return stopped('Plugin operation cancelled before dispatch.', false, true);
      if (context.signal.aborted) return this.failure(new PluginCallError(pluginAbortCode(context.signal), 'Plugin operation stopped before dispatch.'), false, true, context.signal);
      sent = true; const value = await this.invoke(operation.binding, declared.handler, operation.arguments, context, { tool: declared });
      const execution = parseExecution(value); if (declared.output && execution.outcome === 'succeeded') validateSchemaInput(declared.output, execution.value);
      result = { ...execution, value: this.brokers.redact(execution.value) };
    } catch (error) {
      const released = await this.stopBinding(operation.binding);
      result = this.failure(error, sent && declared.effect !== 'read', released, context.signal);
    }
    if (!await this.brokers.settleImports(context.taskId, context.attemptId)) return { outcome: 'uncertain', released: false, value: { error: 'Plugin import resource cleanup is unconfirmed. Conflicting work remains blocked.', observation: result.value, effectMayHaveOccurred: declared.effect !== 'read' } };
    return result;
  }
  async recover(binding: PluginBinding, tool: PluginTool, args: Record<string, unknown>, context: PluginOperationContext): Promise<PluginExecution> {
    const released = binding.processId ? await (this.options.probeReleased ?? (id => new WindowsProcess(join(dirname(this.options.workerPath ?? join(__dirname, 'plugin-worker.cjs')), 'AdaJob.exe')).probeReleased(id)))(binding.processId) : false;
    if (!released) return { outcome: 'uncertain', released: false, value: { error: 'The admitted plugin process cleanup is unconfirmed. No call was replayed.', effectMayHaveOccurred: tool.effect !== 'read' } };
    for (const [key, item] of this.closing) if (item.session.binding.processId === binding.processId && samePlugin(item.session.reference, binding.package)) this.closing.delete(key);
    let diagnostic: string | undefined;
    try {
      const installed = await this.installed(binding, tool.grants), declared = installed.manifest.contributes.tools?.find(item => item.id === tool.id);
      if (!declared || canonical(declared) !== canonical(tool)) throw new Error('Admitted recovery descriptor changed.');
      if (tool.recovery) { const result = parseExecution(await this.invoke(binding, tool.recovery, args, context, { method: 'recover', tool })); return { ...result, value: this.brokers.redact(result.value) }; }
    } catch (error) { diagnostic = pluginFailureMessage(error, value => this.brokers.redact(value)); }
    return { outcome: tool.effect === 'read' ? 'failed' : 'uncertain', released, value: { error: 'Plugin call was interrupted. Its admitted version is unavailable or has no reconciliation handler. No call was replayed.', ...(diagnostic ? { diagnostic } : {}), effectMayHaveOccurred: tool.effect !== 'read' } };
  }
  async action(binding: PluginBinding, id: string, args: Record<string, unknown>, context: PluginOwnerActionContext): Promise<PluginExecution> {
    if (context.owner !== true) throw new Error('Plugin account actions require an explicit owner command.');
    const installed = await this.options.packages.inspect(binding.package), action = installed.manifest.contributes.actions?.find(action => action.id === id);
    if (!action) throw new Error('Plugin account action is unavailable.');
    await this.options.selections.requireBinding(binding, action.grants, action.cleanup); validateSchemaInput(action.input, args);
    this.brokers.rememberActionSecrets(action.input, args);
    const run = async (): Promise<PluginExecution> => {
      try {
        const value = await this.invoke(binding, action.handler, args, context, { cleanup: action.cleanup, action, timeout: this.options.ownerActionMs ?? 180000 });
        const execution = parseExecution(value); if (action.output && execution.outcome === 'succeeded') validateSchemaInput(action.output, execution.value); return { ...execution, value: this.brokers.redact(execution.value) };
      } catch (error) {
        return this.failure(error, action.effect !== 'read', await this.stopBinding(binding), context.signal);
      }
    };
    if (action.effect === 'read') return run();
    return this.ownerActions.execute(binding, id, args, context, run);
  }
  private failure(error: unknown, effectMayHaveOccurred: boolean, released: boolean, signal: AbortSignal): PluginExecution {
    const code = error instanceof PluginCallError ? error.code : signal.aborted ? pluginAbortCode(signal) : 'plugin_failed';
    return { outcome: effectMayHaveOccurred || !released ? 'uncertain' : code === 'plugin_cancelled' ? 'cancelled' : 'failed', released,
      value: { code, error: pluginFailureMessage(error, value => this.brokers.redact(value)), ...(effectMayHaveOccurred ? { effectMayHaveOccurred: true, retryGuidance: 'Inspect the destination before issuing another change. This call was not replayed.' } : {}), ...(!released ? { cleanupUnconfirmed: true } : {}) } };
  }
  /** Task hooks are bounded read-only notifications. Returned text remains package guidance, never owner authority. */
  async notify(event: 'task-start' | 'task-stop', context: PluginOperationContext, input: unknown = null): Promise<{ package: PluginRef; hookId: string; guidance?: string; error?: string }[]> {
    const results: { package: PluginRef; hookId: string; guidance?: string; error?: string }[] = [];
    if (Buffer.byteLength(canonical(input)) > 64000) throw new Error('Plugin task notification input exceeds its limit.');
    const notification = { ...context, signal: AbortSignal.any([context.signal, AbortSignal.timeout(15000)]) }; let remainingGuidance = 32000, remainingDiagnostic = 8000;
    for (const item of (await this.catalog()).hooks.filter(item => item.contribution.event === event)) {
      try {
        if (notification.signal.aborted) throw new Error('Plugin task notification deadline expired.');
        const value = await this.invoke({ ...item.binding, processId: randomUUID() }, item.contribution.handler, input, notification, { phase: 'prepare', timeout: 5000 });
        if (value !== null && value !== undefined && (!plainObject(value) || Object.keys(value).some(key => key !== 'guidance') || value.guidance !== undefined && (typeof value.guidance !== 'string' || value.guidance.length > 8000))) throw new Error('Task hook returned an invalid notification result.');
        const guidance = plainObject(value) && typeof value.guidance === 'string' ? String(this.brokers.redact(value.guidance)).slice(0, remainingGuidance).toWellFormed() : undefined;
        if (guidance) remainingGuidance -= guidance.length;
        results.push({ package: item.package, hookId: item.contribution.id, ...(guidance ? { guidance } : {}) });
      } catch (error) {
        const diagnostic = pluginFailureMessage(error, value => this.brokers.redact(value)).slice(0, Math.min(2048, remainingDiagnostic)); remainingDiagnostic -= diagnostic.length;
        results.push({ package: item.package, hookId: item.contribution.id, error: diagnostic || 'Additional plugin task notification failed.' });
        if (notification.signal.aborted) break;
      }
    }
    return results;
  }
  async stopPackage(reference: PluginRef): Promise<boolean> {
    for (const call of this.calls) if (samePlugin(call.binding.package, reference)) call.controller.abort();
    return this.stopSessions(session => samePlugin(session.reference, reference));
  }
  private async stopBinding(binding: PluginBinding) {
    for (const call of this.calls) if (samePlugin(call.binding.package, binding.package) && call.binding.generation === binding.generation && call.binding.processId === binding.processId) call.controller.abort();
    return this.stopSessions(session => samePlugin(session.reference, binding.package) && session.binding.generation === binding.generation && session.binding.processId === binding.processId);
  }
  private async stopSessions(matches: (session: Session) => boolean) {
    const sessions = [...this.sessions].filter(([, session]) => matches(session));
    const existing = [...this.closing.values()].filter(item => matches(item.session)).map(item => item.done);
    const jobs = sessions.map(([key, session]) => {
      this.sessions.delete(key);
      const done = (async () => {
        const installed = await this.options.packages.inspect(session.reference).catch(() => null);
        if (installed) {
          const signal = AbortSignal.timeout(2000), scope: PluginBrokerScope = { binding: session.binding, manifest: installed.manifest, signal, authorize: async () => true, cleanup: true };
          try { await session.peer.request({ binding: session.binding, method: 'deactivate', cleanup: true }, scope, 2000); } catch { /* Owned process termination follows bounded graceful teardown. */ }
        }
        return session.peer.close();
      })().catch(() => false);
      this.closing.set(key, { session, done });
      void done.then(released => { if (released && this.closing.get(key)?.done === done) this.closing.delete(key); });
      return done;
    });
    return (await Promise.all([...existing, ...jobs])).every(Boolean);
  }
  async closeTask(taskId: string) {
    for (const call of this.calls) if (call.taskId === taskId) call.controller.abort();
    return this.stopSessions(session => session.taskId === taskId);
  }
  async retainOnly(taskIds: Set<string>) { const all = [...this.sessions.values(), ...[...this.closing.values()].map(item => item.session)], stale = new Set(all.filter(session => session.taskId && !taskIds.has(session.taskId)).map(session => session.taskId!)); return (await Promise.all([...stale].map(id => this.closeTask(id)))).every(Boolean); }
  hasPending(taskId?: string) { return [...this.calls].some(call => taskId === undefined || call.taskId === taskId) || [...this.closing.values()].some(item => taskId === undefined || item.session.taskId === taskId); }
  async suspend() { this.suspended = true; for (const call of this.calls) call.controller.abort(); return this.stopSessions(() => true); }
  async resume(releaseDigest?: string) { const state = await this.options.selections.read(); if (releaseDigest !== undefined && state.active.releaseDigest !== releaseDigest) throw new Error('Plugin selection does not match the resumed release.'); this.suspended = false; }
  async close() { this.unsubscribe(); for (const call of this.calls) call.controller.abort(); return this.stopSessions(() => true); }
}
function parseExecution(value: unknown): PluginExecution {
  if (!plainObject(value) || !['succeeded', 'failed', 'cancelled', 'uncertain'].includes(String(value.outcome)) || typeof value.released !== 'boolean' || !Object.hasOwn(value, 'value')) throw new Error('Plugin returned an invalid execution result.');
  return value as PluginExecution;
}
