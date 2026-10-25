import { join } from 'node:path';
import type { ToolSchema } from '../models/request.ts';
import type { Resource, Task } from '../../../../packages/protocol/src/work.ts';
import type { PluginInstallSource, PluginLibraryState, PluginManagementCommand, PluginRef } from '../../../../packages/protocol/src/plugins.ts';
import { canonical, digest, samePlugin } from '../../../../packages/plugins/src/identity.ts';
import { withFileLock } from '../../../../packages/plugins/src/files.ts';
import { readPluginData, writePluginData } from './protected-state.ts';
import { WindowsProcess } from '../work/process.ts';
import { withPluginTaskProcesses } from './task-processes.ts';
import type { PluginManager } from './manager.ts';
import developmentGuide from '../../../../resources/prompts/plugin-development.md';

const text = { type: 'string', minLength: 1, maxLength: 2048 };
const reference = { type: 'object', additionalProperties: false, required: ['id', 'version', 'digest'], properties: { id: text, version: text, digest: { type: 'string', pattern: '^[a-f0-9]{64}$' } } };
const source = { oneOf: [
  { type: 'object', additionalProperties: false, required: ['kind', 'path'], properties: { kind: { const: 'local' }, path: text } },
  { type: 'object', additionalProperties: false, required: ['kind', 'path'], properties: { kind: { const: 'archive' }, path: text, sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' } } },
  { type: 'object', additionalProperties: false, required: ['kind', 'url'], properties: { kind: { const: 'git' }, url: text, commit: { type: 'string', pattern: '^[a-f0-9]{40}$' }, ref: text, subdirectory: text } },
  { type: 'object', additionalProperties: false, required: ['kind', 'catalog', 'id', 'version'], properties: { kind: { const: 'catalog' }, catalog: text, id: text, version: text } },
] };
export const pluginLibraryToolNames = new Set(['inspect_ada_plugins', 'manage_ada_plugins']);
export const pluginLibraryTools: ToolSchema[] = [
  { type: 'function', function: { name: 'inspect_ada_plugins', description: 'Inspect Ada\'s package library on this server host. Returns exact identities, enabled grants, pending release preparation, progress and repair evidence without executing package code or accessing accounts. Optional package returns declared contributions and acquisition origin. Optional catalog reads a bounded HTTPS catalog. Set development true before developing Ada features to read plugin capabilities, limits and the choice between contributions, source patches and core fixes. Pagination applies to installed packages. Owner tasks only. Call alone.', parameters: { type: 'object', additionalProperties: false, properties: { development: { type: 'boolean' }, package: reference, catalog: text, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, required: [] } } },
  { type: 'function', function: { name: 'manage_ada_plugins', description: 'Install, update, enable, disable or uninstall an Ada package requested by the owner. Use the exact generation and package identity returned by inspect_ada_plugins. Installation acquires immutable bytes without enabling. Enabling requires explicit grants from the manifest; updates preserve existing grants. Credentials and retained state survive disable/uninstall. Source or compiled UI changes stage a verified release and return pending.prepared; deploy its exact release separately with task-fenced request_engine_change. This operation never adopts source changes itself. Call alone. Owner tasks only.', parameters: { type: 'object', additionalProperties: false, required: ['action', 'expectedGeneration'], properties: {
    action: { enum: ['install', 'update', 'enable', 'disable', 'uninstall', 'cancel-pending', 'cancel-job'] }, expectedGeneration: { type: 'integer', minimum: 0 }, pendingId: { type: 'string', minLength: 1, maxLength: 64 }, jobId: { type: 'string', pattern: '^[a-f0-9-]{36}$' }, package: reference, source, disableDependents: { type: 'boolean', description: 'Only for uninstall. Set true only after the owner explicitly authorizes disabling this package and its enabled dependents together.' }, grants: { type: 'array', uniqueItems: true, maxItems: 64, items: { type: 'string', minLength: 1, maxLength: 128 } },
  }, allOf: [ { if: { properties: { action: { enum: ['enable', 'disable', 'update', 'uninstall'] } } }, then: { required: ['package'] } }, { if: { properties: { action: { const: 'install' } } }, then: { required: ['source'] } }, { if: { properties: { action: { const: 'enable' } } }, then: { required: ['grants'] } }, { if: { properties: { action: { const: 'cancel-pending' } } }, then: { required: ['pendingId'] } }, { if: { properties: { action: { const: 'cancel-job' } } }, then: { required: ['jobId'] } } ] } } },
];
type Execution = { outcome: 'succeeded' | 'failed' | 'cancelled' | 'uncertain'; released: boolean; value: unknown };
type Receipt = { format: 1; taskId: string; argumentsDigest: string; processes: string[]; phase: 'running' | 'terminal'; result?: Execution };
type Manager = Pick<PluginManager, 'library' | 'catalog' | 'inspectPackage' | 'manage'>;
function summary(library: PluginLibraryState, offset = 0, limit = 20) {
  const installed = library.installed.slice(offset, offset + limit).map(item => ({ package: item.reference, name: item.manifest.name, description: item.manifest.description, hosts: item.manifest.hosts, grants: item.manifest.grants, integrity: item.integrity, origin: item.receipt.origin }));
  return { ...library, installed, totalInstalled: library.installed.length, nextOffset: offset + installed.length < library.installed.length ? offset + installed.length : null };
}
export class PluginTaskLibrary {
  private readonly live = new Map<string, Promise<Execution>>();
  constructor(private readonly directory: string, private readonly manager: Manager, private readonly task: (id: string) => Promise<Pick<Task, 'intent' | 'purpose'> | null | undefined>, private readonly processes = new WindowsProcess()) {}
  private path(id: string) { if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw new Error('Invalid managed library operation identity.'); return join(this.directory, 'plugins', 'owner-actions', 'task-library', id + '.json'); }
  async prepare(taskId: string, name: string): Promise<Resource[]> {
    const task = await this.task(taskId); if (!task || task.purpose === 'memory-review' || task.intent !== 'run') throw new Error('Package management is available only to a running owner task.');
    return [{ key: 'ada/plugins/library', mode: name === 'inspect_ada_plugins' ? 'read' : 'write' }, ...(name === 'manage_ada_plugins' ? [{ key: 'local', mode: 'write' as const }] : [])];
  }
  async execute(taskId: string, attemptId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<Execution> {
    await this.prepare(taskId, name); signal.throwIfAborted();
    if (!await authorize()) return { outcome: 'cancelled', released: true, value: { error: 'This owner task no longer authorizes library access.' } };
    if (name === 'inspect_ada_plugins') {
      const library = summary(await this.manager.library(), Number(args.offset ?? 0), Number(args.limit ?? 20));
      const guidance = args.development === true ? { development: developmentGuide } : {};
      if (args.package) {
        const item = await this.manager.inspectPackage(args.package as PluginRef), manifest = item.manifest, offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 20);
        const contributions = Object.entries(manifest.contributes).map(([kind, entries]) => ({ kind, count: Array.isArray(entries) ? entries.length : 0, entries: Array.isArray(entries) ? entries.slice(offset, offset + limit).map(entry => ({ id: 'id' in entry ? entry.id : 'path' in entry ? entry.path : kind, ...('description' in entry && typeof entry.description === 'string' ? { description: entry.description.slice(0, 512) } : {}), ...('effect' in entry && typeof entry.effect === 'string' ? { effect: entry.effect } : {}) })) : [] }));
        return { outcome: 'succeeded', released: true, value: { library, ...guidance, package: { reference: item.reference, name: manifest.name, description: manifest.description, license: manifest.license, engines: manifest.engines, hosts: manifest.hosts, entries: manifest.entries, dependencies: manifest.dependencies, conflicts: manifest.conflicts, after: manifest.after, grants: manifest.grants, inventoriedFiles: manifest.files.length, inventoriedBytes: manifest.files.reduce((sum, file) => sum + file.bytes, 0), contributions, receipt: item.receipt } } };
      }
      const catalog = args.catalog ? await this.manager.catalog(String(args.catalog), signal) : undefined, offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 20);
      return { outcome: 'succeeded', released: true, value: { library, ...guidance, ...(catalog ? { catalog: { ...catalog, packages: catalog.packages.slice(offset, offset + limit), totalPackages: catalog.packages.length, nextOffset: offset + limit < catalog.packages.length ? offset + limit : null } } : {}) } };
    }
    const existing = this.live.get(attemptId); if (existing) return existing;
    const promise = this.mutate(taskId, attemptId, args, signal, authorize); this.live.set(attemptId, promise);
    try { return await promise; } finally { this.live.delete(attemptId); }
  }
  private async mutate(taskId: string, attemptId: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<Execution> {
    const path = this.path(attemptId), argumentsDigest = digest(canonical(args));
    return withFileLock(path + '.lock', async () => {
      const previous = await readPluginData<Receipt>(path);
      if (previous) { if (previous.taskId !== taskId || previous.argumentsDigest !== argumentsDigest) throw new Error('Managed library operation identity was reused with different arguments.'); return previous.result ?? this.interrupted(previous); }
      const receipt: Receipt = { format: 1, taskId, argumentsDigest, processes: [], phase: 'running' }; await writePluginData(path, receipt);
      let result: Execution;
      try {
        if (!await authorize()) throw new Error('The owner task changed before package management.'); signal.throwIfAborted();
        const library = await this.manager.library(); if (library.state.active.generation !== args.expectedGeneration) throw new Error('Plugin selection changed. Inspect the library before continuing.');
        const action = String(args.action), reference = args.package as PluginRef, expectedGeneration = Number(args.expectedGeneration);
        let command: PluginManagementCommand;
        if (action === 'enable' || action === 'disable') {
          const current = library.state.active.packages, prior = current.find(item => samePlugin(item.package, reference));
          if (action === 'disable') command = { kind: 'select', expectedGeneration, packages: current.filter(item => !samePlugin(item.package, reference)) };
          else {
            const grants = args.grants as string[]; const grantRevision = prior ? prior.grantRevision + Number(canonical([...prior.grants].sort()) !== canonical([...grants].sort())) : 1;
            command = { kind: 'select', expectedGeneration, packages: [...current.filter(item => item.package.id !== reference.id), { package: reference, enabled: true, grants, grantRevision }] };
          }
        } else if (action === 'install') command = { kind: 'install', source: args.source as PluginInstallSource };
        else if (action === 'update') command = { kind: 'update', package: reference, expectedGeneration, ...(args.source ? { source: args.source as PluginInstallSource } : {}) };
        else if (action === 'uninstall') command = { kind: 'uninstall', package: reference, expectedGeneration, ...(args.disableDependents === undefined ? {} : { disableDependents: args.disableDependents as boolean }) };
        else if (action === 'cancel-pending') command = { kind: 'cancel-pending', expectedGeneration, pendingId: String(args.pendingId ?? '') };
        else if (action === 'cancel-job') command = { kind: 'cancel-job', jobId: String(args.jobId ?? '') };
        else throw new Error('Unknown managed library action.');
        const recordProcess = async (id: string) => { if (!receipt.processes.includes(id)) { receipt.processes.push(id); await writePluginData(path, receipt); } };
        await withPluginTaskProcesses(this.processes, recordProcess, () => this.manager.manage(command, { owner: true, commandId: attemptId, taskId, stageOnly: true, recordProcess, signal, authorize }));
        result = { outcome: 'succeeded', released: true, value: { library: summary(await this.manager.library()), commandId: attemptId, deployment: 'Prepared source releases require a separate task-fenced request_engine_change operation.' } };
      } catch (error) {
        const released = (await Promise.all(receipt.processes.map(id => this.processes.probeReleased(id)))).every(Boolean);
        result = { outcome: released ? signal.aborted ? 'cancelled' : 'failed' : 'uncertain', released, value: { error: error instanceof Error ? error.message : 'Plugin management failed.', commandId: attemptId, effectMayHaveOccurred: true, inspectBeforeRetry: true } };
      }
      receipt.phase = 'terminal'; receipt.result = result; await writePluginData(path, receipt); return result;
    }, signal);
  }
  private async interrupted(receipt: Receipt): Promise<Execution> {
    const released = (await Promise.all(receipt.processes.map(id => this.processes.probeReleased(id)))).every(Boolean);
    return { outcome: released ? 'failed' : 'uncertain', released, value: { error: 'Library management was interrupted. No operation was replayed. Inspect the current library and retained pending release before retrying.', effectMayHaveOccurred: true, library: summary(await this.manager.library()) } };
  }
  async recover(taskId: string, attemptId: string, adapter: string): Promise<Execution> {
    if (adapter === 'inspect_ada_plugins') return { outcome: 'failed', released: true, value: { error: 'Read-only library inspection was interrupted. It can be requested again.' } };
    const receipt = await readPluginData<Receipt>(this.path(attemptId));
    if (!receipt) return { outcome: 'failed', released: true, value: { error: 'Library mutation was not dispatched before restart.' } };
    if (receipt.taskId !== taskId) return { outcome: 'uncertain', released: false, value: { error: 'The retained library operation belongs to another task.' } };
    return receipt.result?.released ? receipt.result : this.interrupted(receipt);
  }
}
