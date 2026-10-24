import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PluginSelections } from '../../../../packages/plugins/src/state.ts';
import { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { resolvePlugins } from '../../../../packages/plugins/src/resolution.ts';
import { PluginBuildCoordinator, type PluginBuildOptions } from './plugin-build.ts';
import { buildIdentity } from '../build-identity.ts';
import { WindowsProcess } from '../work/process.ts';
import { ensureDevelopment } from './development.ts';
import { sourceCheckout } from './source-checkout.ts';

const directory=process.argv[2],controller=new AbortController();
const lines=createInterface({input:process.stdin});let started=false;
lines.on('line',line=>{
  if(started){if(line==='cancel')controller.abort();return;}
  started=true;
  void(async()=>{
    if(!directory)throw new Error('Missing owned build home.');
    const request=JSON.parse(line) as {options:PluginBuildOptions;pendingId:string;expectedGeneration:number;context?:{taskId?:string;stageOnly?:boolean}},namespace=request.options.namespace??'plugins';
    const selections=new PluginSelections(directory,buildIdentity.sourceHash,namespace),state=await selections.read();
    if(state.active.generation!==request.expectedGeneration||state.pending?.id!==request.pendingId||state.pending.kind!=='build'||state.pending.status!=='preparing')throw new Error('The pending build generation changed before worker startup.');
    const processes=new WindowsProcess(join(__dirname,'AdaJob.exe'));
    const repository=request.options.repository??await sourceCheckout(directory)??await ensureDevelopment(directory,processes,controller.signal,async()=>!controller.signal.aborted);
    const store=new PluginPackages(directory,{namespace}),installed=await Promise.all(state.pending.desired.map(item=>store.inspect(item.package)));
    const plan=resolvePlugins(state.pending.desired,installed,buildIdentity.version);
    await new PluginBuildCoordinator(directory,{...request.options,nodeExecutable:process.execPath,repository,processes}).prepareBuild(plan,state.pending,state,controller.signal,value=>process.stdout.write(JSON.stringify({kind:'progress',value})+'\n'),{...request.context,worker:true});
    process.stdout.write(JSON.stringify({kind:'complete'})+'\n');
  })().catch(error=>{process.stdout.write(JSON.stringify({kind:'failed',error:error instanceof Error?error.message:'The owned build failed.'})+'\n');process.exitCode=1;}).finally(()=>{lines.close();process.stdin.pause();});
});
process.stdin.once('end',()=>controller.abort());
