import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {PluginBuildCoordinator} from '../apps/server/src/self-change/plugin-build.ts';
import {PluginSelections} from '../packages/plugins/src/state.ts';
import {EngineState} from '../apps/server/src/self-change/engine-state.ts';
import {canonical} from '../packages/plugins/src/identity.ts';
import type {BuildComposition} from '../packages/protocol/src/plugins.ts';
import type {ChangeProposal} from '../packages/protocol/src/self-change.ts';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
for(const namespace of ['plugins','desktop-plugins'] as const)test(`${namespace} owner UI preparation produces ready review without enqueueing engine adoption`,{skip:process.platform!=='win32'},async()=>{
  const data=await mkdtemp(join(tmpdir(),'Ada staged plugin build ')),id=randomUUID(),selections=new PluginSelections(data,'a'.repeat(64),namespace);
  try{
    const state=await selections.prepare(0,[],'build');
    const body={format:1 as const,upstream:{commit:'a'.repeat(40),sourceHash:'a'.repeat(64)},packages:[],order:[],patches:[],compiledInputs:[],dependencyLockDigest:'a'.repeat(64),generatedSourceDigest:'a'.repeat(64),pluginApi:1 as const,clientContract:'v1',serverContract:'v1'},composition:BuildComposition={...body,digest:hash(canonical(body))};
    const root=join(data,'engine-releases',id),packageRoot=join(root,'package'),files=[];
    for(const path of ['Ada.exe','resources/app/main.cjs','resources/app/desktop-entry.cjs','resources/app/desktop.json','resources/server/node.exe','resources/server/main.cjs','resources/server/runtime-entry.cjs','resources/server/runtime.json','resources/server/engine-probe.cjs','resources/server/engine-worker.cjs','resources/server/engine-desktop-worker.cjs']){const text='Sealed preparation boundary fixture.';await mkdir(dirname(join(packageRoot,path)),{recursive:true});await writeFile(join(packageRoot,path),text);files.push({path,hash:hash(text),bytes:Buffer.byteLength(text)});}
    const manifest={version:1,id,platform:'win32',arch:'x64',protocol:1,schema:24,composition,files};const bytes=JSON.stringify(manifest);await writeFile(join(root,'release.json'),bytes);
    const proposal:ChangeProposal={version:1,id:randomUUID(),taskId:randomUUID(),createdAt:new Date().toISOString(),benefit:'Boundary fixture.',affectedBehavior:['Preparation'],uncertainty:'Evaluation is replaced only in this control-flow fixture.',repository:data,workspace:data,baselineCommit:'a'.repeat(40),evaluator:{hash:'a'.repeat(64),bytes:0},criteria:[]};
    class Prepared extends PluginBuildCoordinator{override async prepare(){return{release:{id,hash:hash(bytes),node:process.version,electron:'1.0.0',schema:24},handoffId:randomUUID(),composition,proposal};}}
    await new Prepared(data,{namespace}).prepareBuild({packages:[],order:[],requiresBuild:true},state.pending!,state,new AbortController().signal,()=>{});
    const ready=await selections.read();assert.equal(ready.pending!.status,'ready');assert.equal(ready.pending!.prepared!.namespace,namespace);assert.equal(ready.active.generation,0);assert.equal((await new EngineState(data).requests()).length,0);
  }finally{assert.equal(dirname(resolve(data)),resolve(tmpdir()));await rm(data,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});
