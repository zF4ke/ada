import { join, resolve } from 'node:path';
import { readFile, lstat } from 'node:fs/promises';
import type { SetupPluginPreparationState } from '../../../packages/protocol/src/self-change.ts';
import { PluginPackages } from '../../../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../../../packages/plugins/src/state.ts';
import { atomicJson, withFileLock } from '../../../packages/plugins/src/files.ts';
import { canonical, digest, packagePath } from '../../../packages/plugins/src/identity.ts';
import { resolvePlugins } from '../../../packages/plugins/src/resolution.ts';
import { PluginBuildCoordinator } from './self-change/plugin-build.ts';
import { ensureDevelopmentBundle } from './self-change/development.ts';
import { sourceInspection } from './self-change/source-inspection.ts';
import { compositionGit } from './self-change/plugin-composition.ts';
import { runningSource } from './self-change/base.ts';
import { WindowsProcess } from './work/process.ts';
import { EnginePackages } from './self-change/engine-packages.ts';
import { assertInstallAvailable } from '../../desktop/src/setup/install-recovery.ts';
import { readInstallation } from '../../desktop/src/installation.ts';

async function main(){
  const[sourceValue,dataValue,namespace,id]=process.argv.slice(2);
  if(!sourceValue||!dataValue||!['plugins','desktop-plugins'].includes(namespace??'')||!id||!/^[a-f0-9-]{36}$/i.test(id))throw new Error('Invalid compatible-build request.');
  const source=resolve(sourceValue),data=resolve(dataValue),scope=namespace as 'plugins'|'desktop-plugins',controller=new AbortController(),signal=controller.signal;
  let state:SetupPluginPreparationState={id,status:'checking',progress:null},pendingId:string|undefined,generation:number|undefined,selections:PluginSelections|undefined;
  const save=async()=>{await atomicJson(join(data,'plugin-compositions/setup-preparations',id+'.json'),{...state,ownerPid:process.pid});process.stdout.write(canonical(state)+'\n');};
  process.stdin.setEncoding('utf8');process.stdin.on('data',(text:string)=>{if(text.includes('cancel'))controller.abort();});process.stdin.once('end',()=>controller.abort());process.stdin.resume();
  await atomicJson(join(data,'plugin-compositions/setup-last.json'),{id});await save();
  try{await withFileLock(join(data,'setup-recovery/install.lock'),async()=>{
    await assertInstallAvailable(data);signal.throwIfAborted();
    if(scope==='plugins'&&!(await readInstallation(data)).components.server)throw new Error('This PC has no installed local server. Prepare desktop plugins here and manage the connected server on its own PC.');
    const target=JSON.parse(await readFile(join(source,'resources/plugin-host/runtime.json'),'utf8').catch(error=>{if(error.code!=='ENOENT')throw error;return readFile(join(source,'resources/server/runtime.json'),'utf8');}));
    const installed=JSON.parse(await readFile(join(data,'app/resources/server/runtime.json'),'utf8').catch(async error=>{if(error.code!=='ENOENT')throw error;return readFile(join(data,'app/resources/app/desktop.json'),'utf8');}));
    const active=await runningSource(data),baseline=active.manifest?.sourceCommit??installed.build?.commit;
    const currentUpstream=active.manifest?.composition?.upstream.commit??installed.composition?.upstream.commit??baseline;
    if(!/^[a-f0-9]{40,64}$/.test(baseline??'')||!/^[a-f0-9]{40,64}$/.test(target.composition?.upstream.commit??target.build?.commit??''))throw new Error('The old or proposed release has no exact retained source identity. Keep the current version and repair its source bundle first.');
    const processes=new WindowsProcess(join(source,'resources/plugin-host/AdaJob.exe'));
    const repository=await ensureDevelopmentBundle(data,join(source,'resources/development'),processes,signal,async()=>!signal.aborted).catch(error=>{throw new Error('The offline source/build kit is missing or failed verification. Keep the current version and prepare its verified build inputs before retrying. '+(error instanceof Error?error.message:''));});
    const old=await sourceInspection(data,repository,signal,baseline);
    if(old.path)await compositionGit(repository,['fetch','--no-tags',old.path,baseline],signal);
    await compositionGit(repository,['cat-file','-e',`${baseline}^{commit}`],signal);
    const initial=active.base.runtime?.hash??active.base.engine?.hash??installed.build.sourceHash;
    selections=new PluginSelections(data,initial,scope);let snapshot=await selections.read();
    if(snapshot.pending)throw new Error('Another plugin composition is pending. Review or cancel it in the library before preparing this update.');
    const store=new PluginPackages(data,{namespace:scope}),desired=structuredClone(snapshot.active.packages);
    if(scope==='plugins'&&!await lstat(join(data,scope,'selection.json')).catch(()=>null)){
      const root=join(source,'resources/server'),inventory=JSON.parse(await readFile(join(root,'builtin-inventory.json'),'utf8'));
      if(inventory.releaseDigest!==target.build.sourceHash||!Array.isArray(inventory.packages))throw new Error('The proposed bundled plugin inventory changed.');
      for(const entry of inventory.packages){const contents=await store.inspectFolder(join(root,packagePath(entry.path)));if(digest(canonical(contents.manifest))!==entry.digest)throw new Error('The proposed bundled package seal changed.');const compiledOnly=target.composition?.compiledInputs?.some((ref:{id:string;version:string;digest:string})=>ref.id===contents.manifest.id&&ref.version===contents.manifest.version&&ref.digest===entry.digest)??false;if(![undefined,'compiled-only'].includes(entry.role)||compiledOnly!==(entry.role==='compiled-only'))throw new Error('The proposed bundled package role differs from its composition.');const installedPackage=await store.publish(contents.manifest,contents.files,{kind:'bundled',release:target.build.sourceHash},signal);if(entry.role!=='compiled-only'&&contents.manifest.hosts.includes('server')&&(entry.defaultEnabled||entry.migrationDefault||contents.manifest.enabledByDefault))desired.push({package:installedPackage.reference,enabled:true,grants:contents.manifest.grants,grantRevision:1});}
    }
    const installedPackages=await Promise.all(desired.map(item=>store.inspect(item.package))),plan=resolvePlugins(desired,installedPackages,target.build.version,target.availableCompiledRefs??[]);
    generation=snapshot.active.generation;snapshot=await selections.prepare(generation,desired,'build');pendingId=snapshot.pending!.id;
    state={...state,status:'building',pendingChange:{namespace:scope,pendingId,generation}};await save();
    const result=await new PluginBuildCoordinator(data,{repository,namespace:scope,nodeExecutable:process.execPath,developmentBundle:join(source,'resources/development'),incomingPluginHost:join(source,'resources/plugin-host'),upstreamCommit:target.composition?.upstream.commit??target.build.commit,currentUpstreamCommit:currentUpstream,baselineCommit:baseline,processes}).prepare(plan,snapshot.pending!,snapshot,signal,progress=>{state={...state,progress};process.stdout.write(canonical(state)+'\n');});
    const descriptor={proposalId:result.proposal.id,release:result.release,compositionDigest:result.composition.digest,packagePath:(await new EnginePackages(data,processes).verify(result.release,signal)).root,handoffId:result.handoffId,namespace:scope};
    await selections.ready(generation,pendingId,descriptor);state={...state,status:'ready',prepared:{namespace:scope,pendingId,generation,descriptor}};await save();
  },signal);}catch(error){
    if(selections&&pendingId&&generation!==undefined){const current=await selections.read();if(current.active.generation===generation&&current.pending?.id===pendingId){if(signal.aborted)await selections.cancel(generation,pendingId);else await selections.block(generation,pendingId,error instanceof Error?error.message:'Preparation stopped.');}}
    state={...state,status:signal.aborted?'cancelled':'failed',...(signal.aborted?{pendingChange:undefined,prepared:undefined}:{}),error:error instanceof Error?error.message:'The compatible build could not be prepared.'};await save();
  }finally{process.stdin.pause();}
}
main().catch(error=>{process.stderr.write(error instanceof Error?error.message:'Preparation failed.');process.exitCode=1;});
