import { restorePluginInputs } from '../../../../packages/plugins/src/restore.ts';
import { join } from 'node:path';
import type { PluginSelection, RuntimePluginSelection } from '../../../../packages/protocol/src/plugins.ts';
import type { RuntimeSwitch } from '../../../../packages/protocol/src/self-change.ts';
import { committedPluginSelection, PluginSelections } from '../../../../packages/plugins/src/state.ts';
import { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { atomicJson, optionalJson, withFileLock } from '../../../../packages/plugins/src/files.ts';
import { canonical, validDigest } from '../../../../packages/plugins/src/identity.ts';
import { buildIdentity } from '../build-identity.ts';
import { satisfies } from '../../../../packages/plugins/src/semver.ts';
import { samePlugin } from '../../../../packages/plugins/src/identity.ts';
import { requirePluginSelectionStateCompatibility } from '../plugins/state-contract.ts';

export type PluginCompositionStartup = { handoffId: string; pendingId: string; expectedGeneration: number; targetReleaseDigest: string; buildCompositionDigest: string; desired: PluginSelection[]; mode?:'adopt'|'restore' };
type Journal = { format: 1; startup: PluginCompositionStartup; previous: RuntimePluginSelection; previousDesktop?:RuntimePluginSelection;
  committed?: RuntimePluginSelection;
  phase: 'prepared' | 'selected' | 'committed' | 'restoring' | 'restored'; createdAt: string; error?: string };
const same = (a: RuntimePluginSelection, b: RuntimePluginSelection) => a.releaseDigest === b.releaseDigest && a.buildCompositionDigest === b.buildCompositionDigest && canonical(a.packages) === canonical(b.packages) && canonical(a.uninstalled ?? []) === canonical(b.uninstalled ?? []);
const committed = (journal: Journal): RuntimePluginSelection => journal.committed ?? { ...journal.previous, generation: journal.startup.expectedGeneration + 1, releaseDigest: journal.startup.targetReleaseDigest, buildCompositionDigest: journal.startup.buildCompositionDigest, packages: journal.startup.desired };
const reboundDesktop = (journal: Journal): RuntimePluginSelection | undefined => journal.previousDesktop && (journal.previousDesktop.releaseDigest === journal.startup.targetReleaseDigest ? journal.previousDesktop : { ...journal.previousDesktop, generation: journal.previousDesktop.generation + 1, releaseDigest: journal.startup.targetReleaseDigest, buildCompositionDigest: journal.startup.buildCompositionDigest });

/** This journal is the recovery boundary across code pointers and the package-selection CAS. */
export class PluginCompositionHandoff {
  private readonly selections: PluginSelections;
  private readonly root: string;
  constructor(private readonly directory: string, private readonly initialReleaseDigest = buildIdentity.sourceHash) {
    this.selections = new PluginSelections(directory, initialReleaseDigest); this.root = join(directory, 'plugin-compositions');
  }
  private file(id: string) { if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) throw new Error('Invalid plugin handoff identity.'); return join(this.root, 'handoffs', id + '.json'); }
  async read(id: string) { return optionalJson<Journal>(this.file(id)); }
  async prepare(request: RuntimeSwitch, targetMetadata?:{build?:{version?:string};composition?:{digest:string};availableCompiledRefs?:import('../../../../packages/protocol/src/plugins.ts').PluginRef[]}): Promise<PluginCompositionStartup | undefined> {
    if(request.mode==='restore'&&!request.pluginComposition){
      const state=await this.selections.read(),target=request.target?.hash??buildIdentity.sourceHash;
      if(state.active.releaseDigest!==target){
        let previous=state.previous?.releaseDigest===target?state.previous:undefined;
        if(!previous){const {readdir}=await import('node:fs/promises');for(const name of(await readdir(join(this.root,'handoffs')).catch(error=>{if(error.code==='ENOENT')return[];throw error;})).filter(name=>/^[a-f0-9-]{36}\.json$/.test(name))){const journal=await this.read(name.slice(0,-5));if(journal?.previous.releaseDigest===target)previous=journal.previous;}}
        if(!previous)throw new Error('The previous code has no retained compatible plugin selection. Keep the current version and inspect the recovery inputs.');
        const buildCompositionDigest=targetMetadata?.composition?.digest??previous.buildCompositionDigest;
        if(!buildCompositionDigest)throw new Error('This older code has no plugin composition contract. Use the retained recovery manager instead of activating incompatible packages.');
        const desired=previous.packages.map(item=>{const current=state.active.packages.find(current=>current.package.id===item.package.id);const grants=current?item.grants.filter(grant=>current.grants.includes(grant)):item.grants;return{...item,grants,grantRevision:current?current.grantRevision+Number(canonical([...grants].sort())!==canonical([...current.grants].sort())):1};});
        const pending=await this.selections.prepare(state.active.generation,desired,'build');
        try {
          await restorePluginInputs(this.directory, 'plugins', desired.filter(item => item.enabled).map(item => item.package));
          await requirePluginSelectionStateCompatibility(this.directory, 'plugins', new PluginPackages(this.directory), desired);
        } catch (error) { await this.selections.cancel(state.active.generation, pending.pending!.id); throw error; }
        request.pluginComposition={pendingId:pending.pending!.id,expectedGeneration:state.active.generation,desired,buildCompositionDigest};
      }
    }
    if (!request.pluginComposition) return;
    const specification = request.pluginComposition;
    if (!request.target&&request.mode!=='restore' || !validDigest(specification.buildCompositionDigest)) throw new Error('A plugin build change requires an exact sealed release.');
    return withFileLock(join(this.root, 'handoff.lock'), async () => {
      const prior = await this.read(request.id);
      const startup: PluginCompositionStartup = { ...specification, handoffId: request.id, targetReleaseDigest: request.target?.hash??buildIdentity.sourceHash,mode:request.mode };
      if (prior) { if (canonical(prior.startup) !== canonical(startup) || ['restoring', 'restored'].includes(prior.phase)) throw new Error('Plugin handoff identity changed or was restored.'); return prior.startup; }
      const state = await this.selections.read();
      if (state.active.generation !== specification.expectedGeneration || state.pending?.id !== specification.pendingId || state.pending.cancellationRequested || !['preparing','ready'].includes(state.pending.status) || state.pending.kind !== 'build' || canonical(state.pending.desired) !== canonical(specification.desired)) throw new Error('The desired plugin generation changed before handoff.');
      const packages = new PluginPackages(this.directory);
      for (const selected of specification.desired) if (selected.enabled) await packages.inspect(selected.package);
      await requirePluginSelectionStateCompatibility(this.directory, 'plugins', packages, specification.desired);
      const desktop=await new PluginSelections(this.directory,this.initialReleaseDigest,'desktop-plugins').read();
      if(desktop.pending)throw new Error('Finish or cancel the pending desktop plugin change before adopting another personal release.');
      const localPackages=new PluginPackages(this.directory,{namespace:'desktop-plugins'});
      await requirePluginSelectionStateCompatibility(this.directory, 'desktop-plugins', localPackages, desktop.active.packages);
      for(const selection of desktop.active.packages)if(selection.enabled){
        const installed=await localPackages.inspect(selection.package);
        if(!satisfies(targetMetadata?.build?.version??buildIdentity.version,installed.manifest.engines.ada)||!satisfies('1.0.0',installed.manifest.engines.pluginApi))throw new Error(`Desktop plugin ${selection.package.id} is incompatible with the proposed release.`);
        if((installed.manifest.entries?.desktop||installed.manifest.contributes.patches?.length||installed.manifest.contributes.views?.some(view=>view.kind==='compiled'))&&!targetMetadata?.availableCompiledRefs?.some(item=>samePlugin(item,selection.package)))throw new Error(`Desktop plugin ${selection.package.id} needs a composition containing its exact compiled/source inputs.`);
      }
      await atomicJson(this.file(request.id), { format: 1, startup, previous: state.active,previousDesktop:desktop.active, committed: committedPluginSelection(state.active, state.pending, { releaseDigest: startup.targetReleaseDigest, buildCompositionDigest: startup.buildCompositionDigest }, new Date().toISOString()), phase: 'prepared', createdAt: new Date().toISOString() } satisfies Journal);
      return startup;
    });
  }
  async select(id: string) {
    return withFileLock(join(this.root, 'handoff.lock'), async () => {
      const journal = await this.read(id); if (!journal || ['restoring', 'restored'].includes(journal.phase)) throw new Error('The plugin handoff is not ready.');
      const state = await this.selections.read(), target = journal.startup;
      await requirePluginSelectionStateCompatibility(this.directory, 'plugins', new PluginPackages(this.directory), target.desired);
      const desktopSelections=new PluginSelections(this.directory,this.initialReleaseDigest,'desktop-plugins'),desktop=await desktopSelections.read();
      if(journal.previousDesktop&&desktop.active.releaseDigest!==target.targetReleaseDigest&&(desktop.active.generation!==journal.previousDesktop.generation||!same(desktop.active,journal.previousDesktop)||desktop.pending))throw new Error('Desktop plugin selection changed before release adoption.');
      const expectedDesktop = reboundDesktop(journal);
      if (expectedDesktop && desktop.active.releaseDigest === target.targetReleaseDigest && (desktop.active.generation !== expectedDesktop.generation || !same(desktop.active, expectedDesktop) || desktop.pending)) throw new Error('Desktop plugin inventory changed after provisional adoption.');
      if (state.active.releaseDigest === target.targetReleaseDigest && state.active.buildCompositionDigest === target.buildCompositionDigest && canonical(state.active.packages) === canonical(target.desired)) {
        if(state.active.generation!==target.expectedGeneration+1||state.pending||!same(state.active,committed(journal)))throw new Error('Plugin selection changed after provisional adoption.');
        if(journal.previousDesktop&&desktop.active.releaseDigest!==target.targetReleaseDigest)await desktopSelections.rebindRelease(desktop.active.generation,{releaseDigest:target.targetReleaseDigest,buildCompositionDigest:target.buildCompositionDigest},desktop);
        await atomicJson(this.file(id), { ...journal, phase: 'selected' }); return state;
      }
      if (!same(state.active, journal.previous)) throw new Error('Plugin inventory changed before release adoption.');
      const selected = await this.selections.commit(target.expectedGeneration, target.pendingId, { releaseDigest: target.targetReleaseDigest, buildCompositionDigest: target.buildCompositionDigest }, state);
      if(journal.previousDesktop&&desktop.active.releaseDigest!==target.targetReleaseDigest)await desktopSelections.rebindRelease(desktop.active.generation,{releaseDigest:target.targetReleaseDigest,buildCompositionDigest:target.buildCompositionDigest},desktop);
      await atomicJson(this.file(id), { ...journal, phase: 'selected' }); return selected;
    });
  }
  async complete(id: string) {
    const journal = await this.read(id); if (!journal) return;
    const active = (await this.selections.read()).active;
    if (journal.phase !== 'selected' || active.generation !== journal.startup.expectedGeneration + 1 || !same(active, committed(journal))) throw new Error('Plugin generation did not commit with its release.');
    const expectedDesktop = reboundDesktop(journal), desktop = expectedDesktop && (await new PluginSelections(this.directory,this.initialReleaseDigest,'desktop-plugins').read()).active;
    if(expectedDesktop && desktop && (desktop.generation !== expectedDesktop.generation || !same(desktop, expectedDesktop)))throw new Error('Desktop plugin base did not commit with its release.');
    await atomicJson(this.file(id), { ...journal, phase: 'committed' });
  }
  async restore(id: string, error?: string) {
    return withFileLock(join(this.root, 'handoff.lock'), async () => {
      const journal = await this.read(id); if (!journal || journal.phase === 'restored') return;
      await atomicJson(this.file(id), { ...journal, phase: 'restoring', ...(error ? { error } : {}) });
      await this.requireRestoreState(journal);
      const state = await this.selections.read();
      const desktopSelections = new PluginSelections(this.directory, this.initialReleaseDigest, 'desktop-plugins'), desktop = await desktopSelections.read(), expectedDesktop = reboundDesktop(journal);
      if (expectedDesktop && desktop.active.releaseDigest === journal.startup.targetReleaseDigest && (desktop.pending || desktop.active.generation !== expectedDesktop.generation || !same(desktop.active, expectedDesktop))) throw new Error('Desktop plugin selection changed during recovery. Keep dispatch stopped.');
      if (!same(state.active, journal.previous)) {
        if (state.active.generation!==journal.startup.expectedGeneration+1||state.pending||!same(state.active,committed(journal))) throw new Error('An unrelated plugin selection changed during recovery. Keep dispatch stopped and inspect the handoff.');
        await this.selections.restoreIfExact(state,journal.previous);
      } else if (state.pending?.id === journal.startup.pendingId) await this.selections.cancel(state.active.generation);
      if(journal.previousDesktop&&desktop.active.releaseDigest===journal.startup.targetReleaseDigest&&!same(desktop.active,journal.previousDesktop))await desktopSelections.restoreIfExact(desktop,journal.previousDesktop);
      await atomicJson(this.file(id), { ...journal, phase: 'restored', ...(error ? { error } : {}) });
    });
  }
  private async requireRestoreState(journal: Journal) {
    await restorePluginInputs(this.directory, 'plugins', journal.previous.packages.filter(item => item.enabled).map(item => item.package));
    if (journal.previousDesktop) await restorePluginInputs(this.directory, 'desktop-plugins', journal.previousDesktop.packages.filter(item => item.enabled).map(item => item.package));
    await requirePluginSelectionStateCompatibility(this.directory, 'plugins', new PluginPackages(this.directory), journal.previous.packages);
    if (journal.previousDesktop) await requirePluginSelectionStateCompatibility(this.directory, 'desktop-plugins', new PluginPackages(this.directory, { namespace: 'desktop-plugins' }), journal.previousDesktop.packages);
  }
  /** Call before importing a selected runtime. Never start a partially committed generation. */
  async recover(restoreCode: (startup: PluginCompositionStartup, previous: RuntimePluginSelection) => Promise<void>) {
    const { readdir } = await import('node:fs/promises');
    const names = await readdir(join(this.root, 'handoffs')).catch(error => { if (error.code === 'ENOENT') return [] as string[]; throw error; });
    for (const name of names.filter(name => /^[a-f0-9-]{36}\.json$/i.test(name)).sort()) {
      const journal = await this.read(name.slice(0, -5));
      if (!journal || ['committed', 'restored'].includes(journal.phase)) continue;
      await this.requireRestoreState(journal);
      await restoreCode(journal.startup, journal.previous);
      await this.restore(journal.startup.handoffId, 'Interrupted release/plugin handoff restored before startup.');
    }
  }
  async restoreRelease(releaseDigest: string, reason: string) {
    const { readdir } = await import('node:fs/promises');
    const names = await readdir(join(this.root, 'handoffs')).catch(error => { if (error.code === 'ENOENT') return [] as string[]; throw error; });
    const journals = await Promise.all(names.filter(name => /^[a-f0-9-]{36}\.json$/i.test(name)).map(name => this.read(name.slice(0, -5))));
    const journal = journals.filter((item): item is Journal => Boolean(item && item.startup.targetReleaseDigest === releaseDigest && item.phase !== 'restored')).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    if (journal) await this.restore(journal.startup.handoffId, reason);
  }
}
