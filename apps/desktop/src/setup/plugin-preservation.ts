import { readFile, rm, lstat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { BuildComposition, PluginState, RuntimePluginSelection, PluginSelection, PluginRef, PluginManifest } from '../../../../packages/protocol/src/plugins.ts';
import { PluginSelections, committedPluginSelection } from '../../../../packages/plugins/src/state.ts';
import { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { canonical, samePlugin, digest, packagePath } from '../../../../packages/plugins/src/identity.ts';
import { satisfies, compareVersions } from '../../../../packages/plugins/src/semver.ts';
import { resolvePlugins } from '../../../../packages/plugins/src/resolution.ts';
import { EnginePackages } from '../../../server/src/self-change/engine-packages.ts';
import { verifyComposition } from '../../../server/src/self-change/plugin-composition.ts';
import type { Components } from '../installation.ts';
import { atomicJson, optionalJson, withFileLock } from '../../../../packages/plugins/src/files.ts';
import { retainedClient } from './retained-client.ts';
import { EngineState } from '../../../server/src/self-change/engine-state.ts';
import { RuntimeReleases } from '../../../server/src/self-change/releases.ts';
import { readInstallation } from '../installation.ts';
import { requirePluginStateCompatibility, requirePluginSelectionStateCompatibility } from '../../../server/src/plugins/state-contract.ts';

export type PluginNamespace = 'plugins' | 'desktop-plugins';
export type PreparedPluginInstall = { namespace: PluginNamespace; pendingId: string; generation: number };
export type BundledPluginUpdate = { name: string; from: PluginRef; to: PluginRef; fromRelease: string; source: { kind: 'bundled'; release: string } };
type Artifact = { build?: { sourceHash?: string; version?: string }; composition?: BuildComposition; availableCompiledRefs?: import('../../../../packages/protocol/src/plugins.ts').PluginRef[] };
export type PluginPreservationReview = { namespaces: { namespace: PluginNamespace; existed?: boolean; initialPackages?:PluginSelection[]; bundledUpdates?: BundledPluginUpdate[]; state: PluginState; compatible: boolean; reasons: string[] }[];
  server: { sourceHash: string | null; compositionDigest: string | null }; desktop: { sourceHash: string | null; compositionDigest: string | null } };

async function artifact(path: string): Promise<Artifact> {
  return readFile(path, 'utf8').then(JSON.parse, error => { if (error.code === 'ENOENT') return {}; throw error; });
}
async function bundledPackages(source:string,data:string,release:string) {
  const root=join(source,'resources/server');
  const metadata=await artifact(join(root,'runtime.json'));
  const inventory=await optionalJson<{format:number;releaseDigest:string;packages:{path:string;digest:string;role?:string;defaultEnabled?:boolean;migrationDefault?:boolean}[]}>(join(root,'builtin-inventory.json'));
  if(!inventory||inventory.format!==1||inventory.releaseDigest!==release||!Array.isArray(inventory.packages)||inventory.packages.length>256)throw new Error('The installer bundled plugin inventory has no matching release identity.');
  const store=new PluginPackages(data),result=[];
  for(const entry of inventory.packages){
    const contents=await store.inspectFolder(join(root,packagePath(entry.path)));
    if(digest(canonical(contents.manifest))!==entry.digest)throw new Error('The installer bundled plugin bytes changed.');
    const compiledOnly=metadata.composition?.compiledInputs?.some(ref=>ref.id===contents.manifest.id&&ref.version===contents.manifest.version&&ref.digest===entry.digest)??false;
    if(![undefined,'compiled-only'].includes(entry.role)||compiledOnly!==(entry.role==='compiled-only'))throw new Error('The installer bundled plugin role differs from its sealed composition.');
    result.push({...contents,role:entry.role,enabled:entry.role!=='compiled-only'&&contents.manifest.hosts.includes('server')&&(entry.defaultEnabled===true||entry.migrationDefault===true||contents.manifest.enabledByDefault===true),reference:{id:contents.manifest.id,version:contents.manifest.version,digest:entry.digest}});
  }
  return result;
}

const declaredAccess = (manifest: PluginManifest) => canonical({ grants: [...manifest.grants].sort(), hosts: [...manifest.hosts].sort(),
  network: manifest.network, externalLinks: manifest.externalLinks, importNamespaces: manifest.importNamespaces, credentials: manifest.credentials });

/** An update changes only a selected immutable package reference, never owner permissions. */
function updatedPackages(item: PluginPreservationReview['namespaces'][number]): PluginSelection[] {
  return item.state.active.packages.map(selection => {
    const update = item.bundledUpdates?.find(update => samePlugin(update.from, selection.package));
    return update ? { ...selection, package: update.to } : selection;
  });
}
export async function reviewPreparedPluginBuild(data: string, namespace: PluginNamespace, pendingId: string, generation: number) {
  if (!['plugins', 'desktop-plugins'].includes(namespace) || !/^[a-f0-9-]{36}$/i.test(pendingId) || !Number.isSafeInteger(generation) || generation < 0) throw new Error('Invalid prepared plugin review identity.');
  const state = await new PluginSelections(data, '0'.repeat(64), namespace).read(), prepared = state.pending?.prepared;
  if (state.active.generation !== generation || state.pending?.id !== pendingId || state.pending.cancellationRequested || state.pending.status !== 'ready' || !prepared || prepared.namespace !== namespace) throw new Error('The prepared plugin generation changed. Review the library again.');
  const sealed = await new EnginePackages(data).verify(prepared.release);
  if (resolve(sealed.root) !== resolve(prepared.packagePath) || sealed.manifest.composition?.digest !== prepared.compositionDigest) throw new Error('The prepared installer no longer matches its sealed composition.');
  const composition = verifyComposition(sealed.manifest.composition);
  const enabled = state.pending.desired.filter(item => item.enabled);
  const seal=sealed.manifest.pluginSelection;
  if (!seal || seal.namespace!==namespace || seal.pendingId!==pendingId || seal.expectedGeneration!==state.active.generation || canonical(seal.desired)!==canonical(state.pending.desired) || enabled.some(item => !composition.packages.some(ref => samePlugin(ref, item.package)))) throw new Error('The prepared installer does not contain the exact desired package generation.');
  return { executable: join(sealed.root, 'Ada.exe'), args: ['--ada-setup', '--ada-plugin-prepared', namespace, pendingId, String(generation)], environment: { ADA_SETUP_DATA_DIR: resolve(data) }, source: sealed.root, prepared: state.pending.prepared! };
}

/** Snapshot both namespaces before shutdown; immutable packages and generations identify preservation. */
export async function inspectPluginPreservation(source: string, data: string, prepared?: PreparedPluginInstall): Promise<PluginPreservationReview | undefined> {
  const server = await artifact(join(source, 'resources/server/runtime.json')), desktop = await artifact(join(source, 'resources/app/desktop.json'));
  const namespaces: PluginPreservationReview['namespaces'] = [];
  for (const namespace of ['plugins', 'desktop-plugins'] as const) {
    const stateFile = await readFile(join(data, namespace, 'selection.json'), 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    const target = namespace === 'plugins' ? server : desktop;
    if (!stateFile && !target.composition) continue;
    const state = await new PluginSelections(data, target.build?.sourceHash ?? '0'.repeat(64), namespace).read();
    const initialPackages:PluginSelection[]=[];
    if(!stateFile&&namespace==='plugins'){
      for(const entry of await bundledPackages(source,data,target.build?.sourceHash??''))if(entry.enabled){await requirePluginStateCompatibility(data,namespace,entry.manifest);initialPackages.push({package:entry.reference,enabled:true,grants:entry.manifest.grants,grantRevision:1});}
    }
    const desired = prepared?.namespace === namespace ? state.pending?.desired : state.active.packages, reasons: string[] = [];
    if (prepared?.namespace === namespace) {
      await reviewPreparedPluginBuild(data, namespace, prepared.pendingId, prepared.generation);
      if (state.pending?.prepared?.compositionDigest !== target.composition?.digest) reasons.push('This payload differs from the reviewed plugin composition.');
    } else if (state.pending) reasons.push('Finish or cancel the pending plugin composition before installing a different release.');
    if (target.composition) verifyComposition(target.composition);
    const packages = new PluginPackages(data, { namespace }), bundledUpdates: BundledPluginUpdate[] = [];
    let incoming: Awaited<ReturnType<typeof bundledPackages>> | undefined;
    const installedPackages = [];
    for (const selection of desired ?? []) {
      const installed = await packages.inspect(selection.package);
      let manifest = installed.manifest, reference = installed.reference;
      if (!prepared && !state.pending && installed.receipt.origin.kind === 'bundled' && !installed.receipt.removedAt &&
          !installed.manifest.contributes.patches?.length && installed.manifest.hosts.includes(namespace === 'plugins' ? 'server' : 'desktop')) {
        incoming ??= await bundledPackages(source, data, target.build?.sourceHash ?? '');
        const candidates = incoming.filter(entry => entry.role !== 'compiled-only' && entry.reference.id === selection.package.id && compareVersions(entry.reference.version, selection.package.version) > 0);
        if (candidates.length > 1) reasons.push(`${selection.package.id} has ambiguous bundled updates.`);
        const replacement = candidates.length === 1 ? candidates[0] : undefined;
        if (replacement && target.composition?.packages.some(ref => samePlugin(ref, replacement.reference)) &&
            !replacement.manifest.contributes.patches?.length && declaredAccess(installed.manifest) === declaredAccess(replacement.manifest) &&
            target.build?.version && satisfies(target.build.version, replacement.manifest.engines.ada) && satisfies('1.0.0', replacement.manifest.engines.pluginApi)) {
          await requirePluginStateCompatibility(data, namespace, replacement.manifest);
          bundledUpdates.push({ name: replacement.manifest.name, from: selection.package, to: replacement.reference,
            fromRelease: installed.receipt.origin.release, source: { kind: 'bundled', release: target.build!.sourceHash! } });
          manifest = replacement.manifest; reference = replacement.reference;
        }
      }
      installedPackages.push({ reference, manifest, integrity: installed.integrity });
      if (!selection.enabled) continue;
      try { await requirePluginStateCompatibility(data, namespace, manifest); } catch (error) { reasons.push((error as Error).message); }
      if (!target.composition || !target.build?.version || !satisfies(target.build.version, manifest.engines.ada) || !satisfies('1.0.0', manifest.engines.pluginApi)) reasons.push(`${selection.package.id} is incompatible with this release.`);
      if (manifest.contributes.patches?.length && !target.composition?.packages.some(ref => samePlugin(ref, reference))) reasons.push(`${selection.package.id} source patches need an evaluated recomposition.`);
      if ((manifest.entries?.desktop || manifest.contributes.views?.some(view => view.kind === 'compiled')) && !target.availableCompiledRefs?.some(ref => samePlugin(ref, reference))) reasons.push(`${selection.package.id} compiled views are absent from this release.`);
    }
    const item = { namespace, existed:!!stateFile, ...(!stateFile?{initialPackages}:{}), ...(bundledUpdates.length ? { bundledUpdates } : {}), state, compatible: !reasons.length, reasons };
    if (bundledUpdates.length) {
      try { resolvePlugins(updatedPackages(item), installedPackages, target.build?.version ?? '', target.availableCompiledRefs); }
      catch (error) { reasons.push((error as Error).message); item.compatible = false; }
    }
    namespaces.push(item);
  }
  if (!namespaces.length) return;
  return { namespaces, server: { sourceHash: server.build?.sourceHash ?? null, compositionDigest: server.composition?.digest ?? null }, desktop: { sourceHash: desktop.build?.sourceHash ?? null, compositionDigest: desktop.composition?.digest ?? null } };
}

export async function requirePluginPreservation(source: string, data: string, before: PluginPreservationReview | undefined, updates: Components, prepared?: PreparedPluginInstall, replace = false,verifyRetainedClient=true) {
  const current = await inspectPluginPreservation(source, data, prepared);
  if (canonical(current ?? null) !== canonical(before ?? null)) throw new Error('Plugin packages, desired generation or installer composition changed during Setup. The working release and all retained inputs were preserved.');
  const blocked = current?.namespaces.filter(item => updates[item.namespace === 'plugins' ? 'server' : 'client'] && !item.compatible);
  if (blocked?.length && !replace) throw new Error(`This installer cannot preserve the selected plugins. ${blocked.flatMap(item => item.reasons).join(' ')} Keep the current version or prepare an offline composition from the retained package/source inputs.`);
  if(verifyRetainedClient&&updates.server&&!updates.client&&(await lstat(join(data,'app/Ada.exe')).catch(()=>null))?.isFile()&&(await readInstallation(data)).components.client){
    const effective=await retainedClient(data,join(data,'app'),(await new EngineState(data).selection())?.current??null,(await new RuntimeReleases(data).selection())?.current??null);
    const retained=await artifact(join(effective.overlay??join(effective.root,'resources/app'),'desktop.json')),server=current?.namespaces.find(item=>item.namespace==='plugins');
    const prior=server?.existed===false?server.initialPackages:prepared?.namespace==='plugins'?server?.state.pending?.desired:server?updatedPackages(server):undefined;
    const desired=replace&&!server?.compatible&&prepared?.namespace!=='plugins'?prior?.map(item=>({...item,enabled:false})):prior,store=new PluginPackages(data);
    const initial=server?.existed===false||server?.bundledUpdates?.length?await bundledPackages(source,data,current!.server.sourceHash??''):[];
    for(const selected of desired??[])if(selected.enabled){const installed=initial.find(item=>samePlugin(item.reference,selected.package))??await store.inspect(selected.package);if((installed.manifest.entries?.desktop||installed.manifest.contributes.views?.some(view=>view.kind==='compiled'))&&!retained.availableCompiledRefs?.some(ref=>samePlugin(ref,selected.package)))throw new Error(`Update this PC client too. Its retained renderer cannot display the exact compiled view for ${selected.package.id}. The current version remains selected.`);}
  }
  return current;
}

/** Apply only after the verified file swap, inside its durable recovery transaction. */
export async function commitPluginInstallation(source: string, data: string, review: PluginPreservationReview | undefined, updates: Components, prepared?: PreparedPluginInstall, replace = false, onCommit?:(namespace:PluginNamespace,state:PluginState)=>Promise<void>) {
  await requirePluginPreservation(source, data, review, updates, prepared, replace,false);
  const committed: { namespace: PluginNamespace; previous: RuntimePluginSelection; generation: number }[] = [];
  // Publishing immutable bytes does not select them. Recheck both snapshots after staging.
  for (const item of review?.namespaces ?? []) if (updates[item.namespace === 'plugins' ? 'server' : 'client'] && item.bundledUpdates?.length && item.compatible && !prepared) {
    const target = item.namespace === 'plugins' ? review!.server : review!.desktop;
    if (!target.sourceHash) throw new Error('The installer has no compatible plugin release identity.');
    const packages = new PluginPackages(data, { namespace: item.namespace });
    const incoming = await bundledPackages(source, data, target.sourceHash);
    for (const update of item.bundledUpdates) {
      const entry = incoming.find(entry => entry.role !== 'compiled-only' && samePlugin(entry.reference, update.to));
      if (!entry) throw new Error('The reviewed bundled package is no longer in this installer.');
      await packages.publish(entry.manifest, entry.files, update.source, new AbortController().signal);
    }
  }
  await requirePluginPreservation(source, data, review, updates, prepared, replace, false);
  for (const item of review?.namespaces ?? []) if (updates[item.namespace === 'plugins' ? 'server' : 'client']) {
    const target = item.namespace === 'plugins' ? review!.server : review!.desktop;
    if (!target.sourceHash) throw new Error('The installer has no compatible plugin release identity.');
    const selections = new PluginSelections(data, target.sourceHash, item.namespace);
    if(item.existed===false){
      if(item.namespace==='plugins'){
        const packages=new PluginPackages(data);
        for(const entry of await bundledPackages(source,data,target.sourceHash))await packages.publish(entry.manifest,entry.files,{kind:'bundled',release:target.sourceHash},new AbortController().signal);
      }
      const next=await selections.initializeIfAbsent(item.initialPackages??[],target.compositionDigest);committed.push({namespace:item.namespace,previous:item.state.active,generation:next.active.generation});await onCommit?.(item.namespace,next);continue;
    }
    const next = prepared?.namespace === item.namespace
      ? await selections.commit(prepared.generation, prepared.pendingId, { releaseDigest: target.sourceHash, buildCompositionDigest: target.compositionDigest })
      : replace && !item.compatible
        ? await selections.restoreExact({ ...item.state.active, packages: item.state.active.packages.map(selection => ({ ...selection, enabled: false })), releaseDigest: target.sourceHash, buildCompositionDigest: target.compositionDigest }, item.state.active.generation)
        : item.bundledUpdates?.length
          ? await selections.restoreIfExact(item.state, { ...item.state.active, packages: updatedPackages(item), releaseDigest: target.sourceHash, buildCompositionDigest: target.compositionDigest })
          : await selections.rebindRelease(item.state.active.generation, { releaseDigest: target.sourceHash, buildCompositionDigest: target.compositionDigest }, item.state);
    committed.push({ namespace: item.namespace, previous: item.state.active, generation: next.active.generation });
    await onCommit?.(item.namespace,next);
  }
  return committed;
}

/** The swap journal owns both old snapshots before the first CAS. Unexpected owner changes stop rollback. */
export async function rollbackPluginInstallation(data: string, review: PluginPreservationReview | undefined, updates: Components, prepared?: PreparedPluginInstall, replace = false) {
  await requirePluginRollbackStateCompatibility(data, review, updates);
  const affected=(review?.namespaces??[]).filter(item=>updates[item.namespace==='plugins'?'server':'client']);
  const locked=async(index:number):Promise<void>=>{
    if(index<affected.length)return withFileLock(join(data,affected[index]!.namespace,'selection.lock'),()=>locked(index+1));
    const changes:{path:string;state:PluginState|null}[]=[];
    // Validate both namespaces while both locks are held, before the first write.
    for (const item of [...affected].reverse()) {
    const target = item.namespace === 'plugins' ? review!.server : review!.desktop;
    if (!target.sourceHash) throw new Error('The installer target plugin identity is unavailable.');
    const selections = new PluginSelections(data, target.sourceHash, item.namespace), current = await selections.read();
    const path=join(data,item.namespace,'selection.json');
    if(item.existed===false){
      const state=await optionalJson<PluginState>(path);if(!state)continue;
      const expected={...item.state.active,generation:1,releaseDigest:target.sourceHash,buildCompositionDigest:target.compositionDigest,packages:item.initialPackages??[],updatedAt:state.active.updatedAt};
      if(canonical(state)!==canonical({format:1,active:expected,previous:null,pending:null}))throw new Error(`Plugin namespace ${item.namespace} changed after installer initialization. Keep recovery stopped.`);
      changes.push({path,state:null});continue;
    }
    if (canonical(current) === canonical(item.state)) continue;
    const packages = prepared?.namespace === item.namespace ? item.state.pending?.desired
      : replace && !item.compatible ? item.state.active.packages.map(selection => ({ ...selection, enabled: false })) : updatedPackages(item);
    if (!packages) throw new Error('The original prepared package selection is missing from the recovery journal.');
    const release = { releaseDigest: target.sourceHash, buildCompositionDigest: target.compositionDigest };
    const expected = prepared?.namespace === item.namespace
      ? committedPluginSelection(item.state.active, item.state.pending!, release, '')
      : { ...item.state.active, generation: item.state.active.generation + 1, ...release, packages };
    const identity = (selection: RuntimePluginSelection | null) => selection && canonical({ ...selection, updatedAt: '' });
    // A crash can occur after restoreExact commits but before the swap journal advances.
    const restored = { ...item.state.active, generation: expected.generation + 1 };
    if (!current.pending && identity(current.active) === identity(restored) && identity(current.previous) === identity(expected)) continue;
    if (current.pending || identity(current.active) !== identity(expected) || canonical(current.previous) !== canonical(item.state.active)) throw new Error(`Plugin namespace ${item.namespace} changed after the installer transaction. Keep recovery stopped and review the retained journal.`);
    changes.push({path,state:{format:1,active:{...item.state.active,generation:current.active.generation+1,updatedAt:new Date().toISOString()},previous:current.active,pending:null}});
    }
    for(const change of changes)if(change.state)await atomicJson(change.path,change.state);else await rm(change.path);
  };
  await locked(0);
}

/** Refuse old code before changing installation pointers if newer plugin values cannot be read. */
export async function requirePluginRollbackStateCompatibility(data: string, review: PluginPreservationReview | undefined, updates: Components) {
  for (const item of review?.namespaces ?? []) if (item.existed !== false && updates[item.namespace === 'plugins' ? 'server' : 'client']) {
    await requirePluginSelectionStateCompatibility(data, item.namespace, new PluginPackages(data, { namespace: item.namespace }), item.state.active.packages);
  }
}
