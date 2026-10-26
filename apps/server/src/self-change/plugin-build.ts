import { lstat, mkdir, readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { PluginPendingChange, PluginProgress, PluginResolution, PluginState, BuildComposition } from '../../../../packages/protocol/src/plugins.ts';
import { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../../../../packages/plugins/src/state.ts';
import { atomicJson } from '../../../../packages/plugins/src/files.ts';
import { PluginCompositionAssembler } from './plugin-composition.ts';
import { ChangeCandidates } from './candidates.ts';
import { EnginePackages } from './engine-packages.ts';
import { sourceCheckout } from './source-checkout.ts';
import { runningSource } from './base.ts';
import { buildIdentity } from '../build-identity.ts';
import { WindowsProcess, processEnvironment } from '../work/process.ts';
import { WorkspaceFiles } from '../work/files.ts';
import { compositionGit } from './plugin-composition.ts';
import { retainSourceDifference } from './local-source-patches.ts';
import { resolvePlugins } from '../../../../packages/plugins/src/resolution.ts';
import { samePlugin } from '../../../../packages/plugins/src/identity.ts';
import { incomingCompiledInputs, retainedCompiledInputs } from './compiled-inputs.ts';
import { reuseBuildDependencies } from './build-dependencies.ts';
import { prepareOfflineElectron } from './offline-electron.ts';

export function pluginBuildEvaluatorFor(fullRegression: boolean) { return `import{readFile,readdir}from'node:fs/promises';import{spawnSync}from'node:child_process';import{join}from'node:path';
let input='';for await(const chunk of process.stdin)input+=chunk;const request=JSON.parse(input),checks=[],artifacts=[];
function check(id,args){const r=spawnSync(process.execPath,args,{cwd:process.cwd(),encoding:'utf8',windowsHide:true,maxBuffer:8000000,env:{...process.env,ADA_EVALUATION:'plugin-composition'}}),passed=r.status===0&&!r.error;checks.push({id,passed,detail:(r.error?.message?.trim()||r.stderr?.trim()||r.stdout?.trim()||(passed?'Passed.':'Exited with status '+r.status+'.')).slice(-12000)});return passed;}
check('types',['node_modules/typescript/bin/tsc','--noEmit']);const built=check('build',['scripts/build.mjs']);
if(built){let composition;try{composition=JSON.parse(await readFile('resources/plugin-composition.json','utf8'));}catch{}const full=${fullRegression}||!composition||Boolean(composition.patches?.length);const focused=['plugin-core.test.cjs','plugin-runtime.test.cjs','plugin-state-contract.test.cjs','plugin-worker.test.cjs','plugin-example.test.cjs','plugin-source-guidance.test.cjs','builtin-plugins.test.cjs'];const names=(await readdir('dist/tests')).filter(n=>n.endsWith('.test.cjs')&&(full||focused.includes(n)));if(!full&&focused.some(n=>!names.includes(n)))throw Error('Required plugin compatibility tests are missing.');artifacts.push({name:'test-scope',value:full?'full regression':'plugin compatibility'});check('tests',['--test','--test-concurrency=1',...names.map(n=>join('dist/tests',n))]);let passed=false;try{const s=JSON.parse(await readFile('dist/server/runtime.json','utf8')),d=JSON.parse(await readFile('dist/desktop/desktop.json','utf8'));passed=s.build.sourceHash===d.build.sourceHash&&s.protocol===d.protocol&&s.composition?.digest===d.composition?.digest;artifacts.push({name:'contracts',value:{server:s,desktop:d}});}catch{}checks.push({id:'contracts',passed,detail:passed?'Matching server and desktop source/composition contracts.':'Built component contracts differ.'});}
else for(const id of['tests','contracts'])checks.push({id,passed:false,detail:'Build did not pass.'});
process.stdout.write(JSON.stringify({checks,artifacts}));`; }
export const pluginBuildEvaluator = pluginBuildEvaluatorFor(true);

export type PluginBuildOptions = { repository?: string; upstreamCommit?: string; currentUpstreamCommit?:string; baselineCommit?:string; developmentBundle?:string; incomingPluginHost?:string; namespace?:'plugins'|'desktop-plugins'; nodeExecutable?:string; /** Tests can replace execution, never the default checks. */ processes?: WindowsProcess };
export type PluginBuildContext={taskId?:string;stageOnly?:boolean;recordProcess?:(id:string)=>Promise<void>;worker?:boolean};
/** A selection prepares and qualifies code while the working application remains selected. */
export class PluginBuildCoordinator {
  constructor(private readonly directory: string, private readonly options: PluginBuildOptions = {}) {}
  prepareBuild = async (plan: PluginResolution, pending: PluginPendingChange, snapshot: PluginState, signal: AbortSignal, progress: (value: PluginProgress) => void,context?:PluginBuildContext) => {
    if(process.versions.electron||context?.taskId&&!context.worker)return this.prepareOwned(pending,signal,progress,context);
    const result = await this.prepare(plan, pending, snapshot, signal, progress);
    const namespace=this.options.namespace??'plugins';
    await new PluginSelections(this.directory,buildIdentity.sourceHash,namespace).ready(pending.expectedGeneration,pending.id,{proposalId:result.proposal.id,release:result.release,compositionDigest:result.composition.digest,packagePath:(await new EnginePackages(this.directory).verify(result.release,signal)).root,handoffId:result.handoffId,namespace});
  };
  private async prepareOwned(pending:PluginPendingChange,signal:AbortSignal,progress:(value:PluginProgress)=>void,context?:PluginBuildContext):Promise<void>{
    const node=this.options.nodeExecutable??process.execPath;
    if(process.versions.electron&&!this.options.nodeExecutable)throw new Error('The local standalone build runtime is unavailable. Keep the current version and repair the client plugin host.');
    signal.throwIfAborted();
      const runtime=this.options.nodeExecutable?dirname(node):__dirname,processes=this.options.processes??new WindowsProcess(join(runtime,'AdaJob.exe')),attempt=randomUUID();
      await context?.recordProcess?.(attempt);
      let output='',error='',terminal=false;
      const child=processes.start({attempt,executable:node,arguments:[join(runtime,'plugin-build-worker.cjs'),this.directory],cwd:runtime,environment:processEnvironment(this.directory,runtime),duplex:true,outputRetention:'none'},signal,async()=>!signal.aborted,(channel,bytes)=>{if(channel==='stderr'){error=(error+bytes).slice(-4000);return;}output+=bytes;if(output.length>1_000_000)throw new Error('The build worker response is too large.');let newline;while((newline=output.indexOf('\n'))>=0){const line=output.slice(0,newline);output=output.slice(newline+1);const event=JSON.parse(line);if(event.kind==='progress')progress(event.value);else if(event.kind==='complete')terminal=true;else if(event.kind==='failed')error=String(event.error).slice(0,4000);}});
      await child.ready;
      try{if(child.snapshot().started){const{processes:_processes,...options}=this.options;child.write(JSON.stringify({options,pendingId:pending.id,expectedGeneration:pending.expectedGeneration,context:{taskId:context?.taskId,stageOnly:context?.stageOnly}})+'\n');}}catch(failure){error=failure instanceof Error?failure.message:'The owned build input closed.';child.cancel();}
      const result=await child.done;
      if(!terminal||!result.released||result.outcome!=='exited'||result.exitCode!==0)throw new Error(error||result.error||'The owned build worker stopped before confirming a sealed preparation. Pending source inputs were retained.');
  }
  async prepare(plan: PluginResolution, pending: PluginPendingChange, snapshot: PluginState, signal: AbortSignal, progress: (value: PluginProgress) => void) {
    const suppliedNode=this.options.nodeExecutable??process.execPath,buildNode=join(this.directory,'development/toolchain/node.exe');
    const nodeExecutable=await lstat(buildNode).then(file=>file.isFile()?buildNode:suppliedNode,()=>suppliedNode);
    const selections = new PluginSelections(this.directory, buildIdentity.sourceHash,this.options.namespace??'plugins'), processes = this.options.processes ?? (this.options.nodeExecutable?new WindowsProcess(join(dirname(suppliedNode),'AdaJob.exe')):new WindowsProcess());
    const authorize = async () => { const state = await selections.read(); return !signal.aborted && state.active.generation === pending.expectedGeneration && state.pending?.id === pending.id && !state.pending.cancellationRequested && state.pending.status === 'preparing'; };
    if (snapshot.active.generation !== pending.expectedGeneration || !await authorize()) throw new Error('Plugin selection changed before preparing its source.');
    const repository = this.options.repository ?? await sourceCheckout(this.directory);
    if (!repository) throw new Error('No cached source checkout is available. Install the source/build kit before preparing this composition. The working release remains selected.');
    const active = await runningSource(this.directory);
    const manifest = active.manifest as typeof active.manifest & { composition?: BuildComposition };
    const desktopMetadata=this.options.namespace==='desktop-plugins'?await readFile(join(this.directory,'app/resources/app/desktop.json'),'utf8').then(JSON.parse,error=>{if(error.code==='ENOENT')return null;throw error;}):null;
    const currentUpstream=this.options.currentUpstreamCommit??desktopMetadata?.composition?.upstream.commit ?? manifest?.composition?.upstream.commit ?? buildIdentity.commit;
    const upstreamCommit = this.options.upstreamCommit ?? currentUpstream;
    if (!upstreamCommit) throw new Error('The exact upstream assembly base is unavailable. Retain the working source and choose a verified base.');
    // Missing dependencies are reported before any shutdown. No network or npm lifecycle is needed for recovery.
    const nodeModules=await lstat(join(repository, 'node_modules')).catch(() => null);
    const npm=join(this.directory,'development/toolchain/node_modules/npm/bin/npm-cli.js');
    if (!nodeModules?.isDirectory()&&!await lstat(npm).catch(()=>null)) throw new Error('Cached build dependencies and the offline npm tool are missing. Prepare the locked build kit before stopping Ada.');
    const taskId = randomUUID(), proposalId = randomUUID(), workspace = join(this.directory, 'workspaces', taskId);
    await mkdir(workspace, { recursive: true });
    const policyStore = new PluginPackages(this.directory, { namespace: this.options.namespace ?? 'plugins' });
    const activePackages = await Promise.all(snapshot.active.packages.filter(item => item.enabled).map(item => policyStore.inspect(item.package)));
    let fullRegression = currentUpstream !== upstreamCommit || [...activePackages, ...plan.packages].some(item => Boolean(item.manifest.contributes.patches?.length));
    const saved = await new WorkspaceFiles(workspace).write('plugin-evaluator.mjs', pluginBuildEvaluatorFor(fullRegression), null, signal);
    const candidates = new ChangeCandidates(this.directory, processes,this.options.baselineCommit??buildIdentity.commit,nodeExecutable), prepared = await candidates.create(taskId, proposalId, { repository, assemblyBaseCommit: upstreamCommit,...(this.options.baselineCommit?{evaluationBaselineCommit:this.options.baselineCommit}:this.options.namespace==='desktop-plugins'?{evaluationBaselineCommit:buildIdentity.commit??undefined}:{}),
      benefit: 'Apply the selected exact plugin packages while preserving current owner data.', affectedBehavior: ['Selected plugin tools, views and source patches'],
      uncertainty: 'Arbitrary patches can conflict or fail evaluation. The current release remains available until verified startup.', evaluator: { path: 'plugin-evaluator.mjs', hash: saved.hash },
      criteria: [{ id: 'types', description: 'Type checks pass.', required: true }, { id: 'build', description: 'Both components build.', required: true },
        { id: 'tests', description: 'Applicable plugin compatibility or full source regression tests pass with fake services.', required: true }, { id: 'contracts', description: 'Component source and composition contracts match.', required: true }] }, signal, authorize);
    const namespace=this.options.namespace??'plugins',store=new PluginPackages(this.directory,{namespace});
    const companionNamespace=namespace==='desktop-plugins'?'plugins':'desktop-plugins';
    const companionState=await new PluginSelections(this.directory,buildIdentity.sourceHash,companionNamespace).read();
    const companionStore=new PluginPackages(this.directory,{namespace:companionNamespace});
    const merged=(own:import('../../../../packages/protocol/src/plugins.ts').PluginSelection[])=>{
      const combined=structuredClone(own);
      for(const selected of companionState.active.packages.filter(item=>item.enabled)){const duplicate=combined.find(item=>item.package.id===selected.package.id);if(duplicate&&!samePlugin(duplicate.package,selected.package))throw new Error(`Desktop and server require different immutable versions of ${selected.package.id}. Prepare compatible package versions before building.`);if(!duplicate)combined.push(selected);}
      return combined;
    };
    const inspect=async(reference:import('../../../../packages/protocol/src/plugins.ts').PluginRef)=>companionState.active.packages.some(item=>samePlugin(item.package,reference))?companionStore.inspect(reference):store.inspect(reference);
    const activeDesired=merged(snapshot.active.packages),activeInstalled=await Promise.all(activeDesired.map(item=>inspect(item.package)));
    const activeCompiled=await retainedCompiledInputs(this.directory,namespace,activeDesired,signal,true);
    const activePlan=resolvePlugins(activeDesired,activeInstalled,buildIdentity.version,activeInstalled.map(item=>item.reference));
    const previousAssembly=join(this.directory,'plugin-compositions','legacy-checks',proposalId);
    const assembler=new PluginCompositionAssembler(this.directory,{inspect});
    if(!currentUpstream)throw new Error('The running release has no retained upstream identity. Keep its full source snapshot and recover the exact assembly base before upgrading.');
    await assembler.assemble({repository,candidate:previousAssembly,upstreamCommit:currentUpstream,baselineCommit:prepared.proposal.baselineCommit,plan:activePlan,compiledInputs:activeCompiled,clientContract:'ada-client-v1',serverContract:'ada-server-v1'},signal);
    const previousTree=(await compositionGit(previousAssembly,['write-tree'],signal)).trim();
    const legacy=await retainSourceDifference(store,repository,previousTree,prepared.proposal.baselineCommit,activePlan,prepared.proposal,currentUpstream,signal);
    if(legacy){
      fullRegression = true;
      const desired=[...pending.desired,{package:legacy.reference,enabled:true,grants:[],grantRevision:1}];
      const updated=await selections.updatePending(pending.expectedGeneration,pending.id,desired);pending.desired=updated.pending!.desired;
    }
    const desired=merged(pending.desired),installed=await Promise.all(desired.map(item=>inspect(item.package)));
    plan=resolvePlugins(desired,installed,buildIdentity.version,installed.map(item=>item.reference));
    const retainedInputs=await retainedCompiledInputs(this.directory,namespace,desired,signal,true);
    const compiledInputs=this.options.incomingPluginHost?await incomingCompiledInputs(this.directory,namespace,desired,retainedInputs,this.options.incomingPluginHost,signal):retainedInputs;
    progress({ id: pending.id, phase: 'building', at: new Date().toISOString(), detail: 'Assembling from the exact upstream base.' });
    const assembly = await assembler.assemble({ repository, candidate: prepared.candidate, upstreamCommit, baselineCommit: prepared.proposal.baselineCommit,
      plan,compiledInputs, clientContract: 'ada-client-v1', serverContract: 'ada-server-v1',selection:{pendingId:pending.id,expectedGeneration:pending.expectedGeneration,desired:pending.desired,namespace:this.options.namespace??'plugins'} }, signal);
    await atomicJson(join(this.directory,'plugin-compositions/migrations',pending.id+'.json'),{format:1,pendingId:pending.id,expectedGeneration:pending.expectedGeneration,namespace,baselineCommit:prepared.proposal.baselineCommit,baselineTree:(await compositionGit(repository,['rev-parse',prepared.proposal.baselineCommit+'^{tree}'],signal)).trim(),currentUpstream,previousTree,legacyPackage:legacy?.reference??null,compositionDigest:assembly.composition.digest});
    for (const [side, root] of [['baseline', prepared.baseline], ['candidate', prepared.candidate]] as const) {
      if (!await authorize()) throw new Error('Stopped before preparing build dependencies.');
      progress({ id: pending.id, phase: 'building', at: new Date().toISOString(), detail: `Preparing cached dependencies for the ${side} source.` });
      if (!await reuseBuildDependencies(repository, root, signal)) {
        progress({ id: pending.id, phase: 'building', at: new Date().toISOString(), detail: `Installing locked dependencies offline for the ${side} source.` });
        const result=await processes.run({attempt:randomUUID(),executable:nodeExecutable,arguments:[npm,'ci','--offline','--ignore-scripts','--no-audit','--no-fund'],cwd:root,environment:processEnvironment(this.directory)},signal,authorize);
        if(!result.released||result.outcome!=='exited'||result.exitCode!==0)throw new Error(`The locked dependency inputs for ${root} are missing from the offline cache. Keep the current version and prepare its exact build cache before retrying. ${result.stderr.slice(-2000)}`);
      }
      if (!await authorize()) throw new Error('Stopped after preparing build dependencies.');
      progress({ id: pending.id, phase: 'building', at: new Date().toISOString(), detail: `Checking the offline Electron runtime for the ${side} source.` });
      await prepareOfflineElectron(root, { directory: this.directory, nodeExecutable, processes, signal, authorize });
    }
    for (const side of ['baseline', 'candidate'] as const) {
      progress({ id: pending.id, phase: 'checking', at: new Date().toISOString(), detail: fullRegression ? `Checking the ${side} source in disposable data.` : `Checking ${side} plugin compatibility in disposable data.` });
      const result = await candidates.evaluate(proposalId, randomUUID(), side, signal, authorize);
      if (side === 'candidate' && result.outcome !== 'passed') throw new Error(`The plugin composition failed evaluation. The working version is unchanged. Inspect ${prepared.proposal.workspace}.`);
    }
    await candidates.qualify(proposalId, signal, authorize, { subject: 'Apply the selected plugin composition', body: 'Rebuild the exact upstream base with locked plugin inputs and retain the running release as the comparison baseline.' });
    const environment = { ...processEnvironment(this.directory), ADA_DATA_DIR: this.directory, ADA_COMPOSITION_BUILD: pending.id,ADA_COMPOSITION_NAMESPACE:this.options.namespace??'plugins',ADA_COMPOSITION_BASELINE:prepared.proposal.baselineCommit,ADA_COMPOSITION_OFFLINE:'1',...(this.options.developmentBundle?{ADA_COMPOSITION_DEVELOPMENT:this.options.developmentBundle}:{}),...(this.options.incomingPluginHost?{ADA_COMPOSITION_INCOMING_HOST:this.options.incomingPluginHost}:{}) };
    for (const script of ['scripts/build.mjs', 'scripts/package.mjs']) {
      const result = await processes.run({ attempt: randomUUID(), executable: nodeExecutable, arguments: [script], cwd: prepared.candidate, environment }, signal, authorize);
      if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released || result.truncated) throw new Error(result.stderr || 'The composition package did not build. The working version remains selected.');
    }
    progress({ id: pending.id, phase: 'staging', at: new Date().toISOString(), detail: 'Sealing both artifacts and checking isolated startup.' });
    const release = await new EnginePackages(this.directory, processes).stage(proposalId, randomUUID(), 'release/Ada', signal, authorize);
    const handoffId = randomUUID();
    await atomicJson(join(this.directory, 'plugin-compositions', 'prepared', pending.id + '.json'), { format: 1, pendingId: pending.id, expectedGeneration: pending.expectedGeneration,
      proposalId, release, handoffId, composition: assembly.composition, baseline: prepared.proposal.base, candidate: prepared.candidate, preparedAt: new Date().toISOString() });
    return { release, handoffId, composition: assembly.composition, proposal: prepared.proposal };
  }
}
