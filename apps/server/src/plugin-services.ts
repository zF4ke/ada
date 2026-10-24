import { access, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { BuildComposition, PluginBinding, PluginManifest, PluginRef, PluginSelection } from '../../../packages/protocol/src/plugins.ts';
import { PluginPackages } from '../../../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../../../packages/plugins/src/state.ts';
import { boundedFile } from '../../../packages/plugins/src/files.ts';
import { canonical, samePlugin } from '../../../packages/plugins/src/identity.ts';
import { resolvePlugins } from '../../../packages/plugins/src/resolution.ts';
import { buildIdentity } from './build-identity.ts';
import type { Persistence } from './persistence.ts';
import { PluginRuntime, type PluginRuntimeOptions } from './plugins/runtime.ts';
import { PluginManager } from './plugins/manager.ts';
import { PluginBrokers } from './plugins/brokers.ts';
import { ownedPluginGit } from './plugins/git.ts';
import { pluginImportBroker } from './work/plugin-imports.ts';
import { reservedWorkToolNames } from './work/tools.ts';
import { PluginBuildCoordinator } from './self-change/plugin-build.ts';
import type { PluginCompositionStartup } from './self-change/plugin-handoff.ts';
import { runningSource } from './self-change/base.ts';
import { resolveMcpExecutable } from './mcp/stdio.ts';
import type { RuntimeMetadata } from './self-change/releases.ts';
import { verifyComposition } from './self-change/plugin-composition.ts';
import { PluginTaskLibrary } from './plugins/task-tools.ts';
import { WindowsProcess } from './work/process.ts';
import { requirePluginStateCompatibility } from './plugins/state-contract.ts';

export type PluginServicesOptions = { instanceId: string; suspended?: boolean; probe?: boolean; pluginHandoff?: PluginCompositionStartup; runtimeRoot?: string; fetcher?: typeof fetch; peerFactory?: PluginRuntimeOptions['peerFactory'] };
async function packageRoot(configured?: string) {
  for (const root of configured ? [resolve(configured)] : [__dirname, resolve(__dirname, '../server'), resolve(process.cwd(), 'dist/server')]) {
    try {
      const metadata = JSON.parse((await boundedFile(join(root, 'runtime.json'), 2_000_000)).toString()) as RuntimeMetadata;
      if (metadata.build.sourceHash !== buildIdentity.sourceHash) continue;
      await access(join(root, 'builtin-inventory.json')); return { root, metadata };
    } catch (error) { if (configured || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  throw new Error('The plugin package inventory for this exact Ada build is unavailable. Rebuild or restore the complete release.');
}
export async function createPluginServices(persistence: Persistence, directory: string, options: PluginServicesOptions) {
  const artifact = await packageRoot(options.runtimeRoot), reserved = reservedWorkToolNames();
  if (artifact.metadata.composition) verifyComposition(artifact.metadata.composition);
  const source = await runningSource(directory), selectedDigest = source.base.runtime?.hash ?? source.base.engine?.hash ?? buildIdentity.sourceHash;
  let readyDigest = options.pluginHandoff?.targetReleaseDigest ?? selectedDigest;
  const selections = new PluginSelections(directory, selectedDigest);
  const packages = new PluginPackages(directory, { git: async (cwd, args, signal) => {
    const executable = await resolveMcpExecutable('git'); return ownedPluginGit(directory, executable, undefined, join(artifact.root, 'plugin-git-worker.cjs'))(cwd, args, signal);
  } });
  const brokers = new PluginBrokers(directory, selections, undefined, pluginImportBroker(persistence, directory), options.fetcher);
  let dispatchReady = false;
  let selected: (() => Promise<void>) | undefined;
  const plugins = new PluginRuntime({ directory, packages, selections, brokers, peerFactory: options.peerFactory, workerPath: join(artifact.root, 'plugin-worker.cjs'), suspended: true, reservedToolNames: reserved,
    executionReady: async binding => dispatchReady && binding.releaseDigest === readyDigest });
  const manager = new PluginManager({ packages, selections, runtime: plugins, adaVersion: buildIdentity.version, host: { kind: 'server', id: options.instanceId, local: true },
    buildCompositionDigest: artifact.metadata.composition?.digest ?? null, buildComposition: artifact.metadata.composition, availableCompiledRefs: artifact.metadata.availableCompiledRefs, reservedToolNames: reserved, prepareBuild: new PluginBuildCoordinator(directory).prepareBuild,
    onRuntimeSelection: async () => { try { await selected?.(); manager.setRecovery(); } catch (error) { manager.setRecovery(error instanceof Error ? error.message : 'Optional plugin dispatch remains suspended.'); } } });
  const controller = new AbortController();
  let bootstrapped = !options.probe;
  try {
    await manager.importBundled(artifact.root, controller.signal, options.probe ? { publish: false, initialize: false } : {});
    if (!options.pluginHandoff && !options.probe) await manager.initialize();
  } catch (error) { await manager.close(); await plugins.close(); throw error; }
  const validatePackages = async (desired: PluginSelection[], composition: BuildComposition | undefined) => {
    const installed = [];
    for (const selected of desired) if (selected.enabled) installed.push(await packages.inspect(selected.package));
    resolvePlugins(desired.filter(item => item.enabled), installed, buildIdentity.version, artifact.metadata.availableCompiledRefs, reserved);
    for (const item of installed) {
      await requirePluginStateCompatibility(directory, 'plugins', item.manifest);
      if (!item.manifest.hosts.includes('server')) throw new Error('The selected plugin does not support the server host.');
      if ((item.manifest.entries?.desktop || item.manifest.contributes.views?.some(view => view.kind === 'compiled')) && !artifact.metadata.availableCompiledRefs?.some(reference => samePlugin(reference, item.reference))) throw new Error('A selected compiled plugin is absent from this personal release.');
      if (item.manifest.contributes.patches?.length && !composition?.packages.some(reference => samePlugin(reference, item.reference))) throw new Error('A selected source patch is absent from this personal release composition.');
    }
  };
  try {
    if (options.probe && await lstat(join(selections.root, 'selection.json')).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) {
      const state = await selections.read(), seal = artifact.metadata.pluginSelection;
      const planned = seal?.namespace === 'plugins' && state.pending?.id === seal.pendingId && state.active.generation === seal.expectedGeneration && canonical(state.pending.desired) === canonical(seal.desired);
      if (planned) await validatePackages(seal.desired, artifact.metadata.composition);
      else {
        if (state.active.buildCompositionDigest !== (artifact.metadata.composition?.digest ?? null)) throw new Error('The qualification probe found a retained plugin composition which differs from this artifact. Prepare or restore the exact composition before replacing Ada.');
        await validatePackages(state.active.packages, artifact.metadata.composition);
      }
    }
  } catch (error) { await manager.close(); await plugins.close(); throw error; }
  const verifyPluginCompositionStartup = async (startup: PluginCompositionStartup) => {
    if (dispatchReady || artifact.metadata.composition?.digest !== startup.buildCompositionDigest || options.pluginHandoff && canonical(options.pluginHandoff) !== canonical(startup)) throw new Error('The provisional plugin composition does not match this running artifact.');
    const state = await selections.read();
    const sealed = artifact.metadata.pluginSelection;
    if (startup.mode !== 'restore' && sealed && (sealed.namespace !== 'plugins' || sealed.pendingId !== startup.pendingId || sealed.expectedGeneration !== startup.expectedGeneration || canonical(sealed.desired) !== canonical(startup.desired))) throw new Error('The requested generation differs from this artifact generation seal.');
    if (state.active.generation !== startup.expectedGeneration || state.pending?.id !== startup.pendingId || canonical(state.pending.desired) !== canonical(startup.desired)) throw new Error('Plugin selection changed before provisional startup validation.');
    await validatePackages(startup.desired, artifact.metadata.composition); readyDigest = startup.targetReleaseDigest;
  };
  const preparePluginResume = async () => {
    dispatchReady = false; if (!await plugins.suspend()) throw new Error('Previous plugin process cleanup is unconfirmed.');
    const running = await runningSource(directory), currentDigest = running.base.runtime?.hash ?? running.base.engine?.hash ?? buildIdentity.sourceHash;
    if (running.base.sourceHash !== buildIdentity.sourceHash || options.pluginHandoff && currentDigest !== options.pluginHandoff.targetReleaseDigest) throw new Error('The selected code pointer does not match this running plugin host.');
    if (!bootstrapped) { await manager.importBundled(artifact.root, controller.signal); await manager.initialize(); bootstrapped = true; }
    readyDigest = currentDigest;
    const active = (await selections.read()).active;
    if (active.releaseDigest !== readyDigest || active.buildCompositionDigest !== (artifact.metadata.composition?.digest ?? null)) throw new Error('The active plugin selection does not match the running release. Keep dispatch suspended and restore the previous composition.');
    await validatePackages(active.packages, artifact.metadata.composition); dispatchReady = true; await plugins.resume(readyDigest); manager.resume();
  };
  selected = preparePluginResume;
  if (!options.suspended && !options.probe) {
    try { await preparePluginResume(); }
    catch (error) {
      if (options.pluginHandoff) { await manager.close(); await plugins.close(); throw error; }
      manager.setRecovery(error instanceof Error ? error.message : 'Optional plugins could not start. Use the library to disable or repair them.');
    }
  }
  const libraryTools = new PluginTaskLibrary(directory, manager, id => persistence.work('task', id), new WindowsProcess(join(artifact.root, 'AdaJob.exe')));
  return { plugins, manager, packages, selections, libraryTools, metadata: artifact.metadata, verifyPluginCompositionStartup, preparePluginResume,
    async suspend() { dispatchReady = false; await manager.suspend(); if (!await plugins.suspend()) throw new Error('Plugin process cleanup is unconfirmed.'); },
    async close() { dispatchReady = false; controller.abort(); await manager.close(); if (!await plugins.close()) throw new Error('Plugin process cleanup is unconfirmed.'); },
    async legacyRoute(path: string): Promise<{ manifest: PluginManifest; binding: PluginBinding; route: NonNullable<PluginManifest['contributes']['legacyRoutes']>[number] } | null> {
      const state = await selections.read(); let found: { manifest: PluginManifest; binding: PluginBinding; route: NonNullable<PluginManifest['contributes']['legacyRoutes']>[number] } | null = null;
      for (const selected of state.active.packages.filter(item => item.enabled)) {
        const item = await packages.metadata(selected.package);
        for (const route of item.manifest.contributes.legacyRoutes ?? []) if (route.path === path) {
          if (found) throw new Error('Two plugins declare the same compatibility route.');
          found = { manifest: item.manifest, route, binding: { package: item.reference, generation: state.active.generation, grantRevision: selected.grantRevision, releaseDigest: state.active.releaseDigest } };
        }
      }
      return found;
    },
    compiledReferences: artifact.metadata.availableCompiledRefs ?? [] as PluginRef[],
  };
}
