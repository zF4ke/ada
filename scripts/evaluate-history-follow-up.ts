import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,unlink,access,rm} from 'node:fs/promises';
import {join,resolve,dirname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {Persistence} from '../apps/server/src/persistence.ts';
import {ModelService} from '../apps/server/src/models/service.ts';
import {LocalTools} from '../apps/server/src/work/tools.ts';
import {WindowsProcess} from '../apps/server/src/work/process.ts';
import {WorkCoordinator} from '../apps/server/src/work/coordinator.ts';
import {ConversationInterpreter} from '../apps/server/src/conversation/interpreter.ts';
import {buildIdentity} from '../apps/server/src/build-identity.ts';
import type {HistoryQuery,HistoryPage} from '../apps/server/src/work/history.ts';

async function absent(path:string){try{await access(path);return false;}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return true;throw error;}}

async function main(){
 if(!process.argv.includes('--live')){console.log('Use --live [--label name] for one synthetic failed-task follow-up through Codex gpt-6.1-sol, low effort, default tier. No local inference, paid fallback, owner task or external tool access.');return;}
 const label=process.argv.includes('--label')?process.argv[process.argv.indexOf('--label')+1]:'candidate';assert.ok(label&&/^[a-z0-9-]+$/i.test(label));
 const directory=await mkdtemp(join(tmpdir(),'Ada history follow-up ')),actual=new Persistence(join(directory,'ada.sqlite'));
 const model='codex/gpt-6.1-sol',deadline=AbortSignal.timeout(120_000),began=performance.now();
 const historyReads:{reader:string;source:string;operationId:string|null;kind:string;fixtureObserved:boolean}[]=[],requests:{id:string;fixtureVisible:boolean;pendingProposalVisible:boolean}[]=[],faults:string[]=[];
 const fixtureValue='receipt-'+randomUUID(),pendingMarker='pending-'+randomUUID();
 const persistence=new Proxy(actual,{get(target,key){const member=Reflect.get(target,key);if(typeof member!=='function')return member;return async(...args:unknown[])=>{
  const result=await Reflect.apply(member,target,args);
  if(key==='work'&&args[0]==='history'){
   const query=args[2] as HistoryQuery,page=result as HistoryPage;
   historyReads.push({reader:String(args[1]),source:query.taskId??String(args[1]),operationId:query.operationId??null,kind:page.kind,fixtureObserved:page.kind==='evidence'&&page.content.includes(fixtureValue)});
  }
  return result;
 };}});
 const models=new ModelService(persistence,directory),tools=new LocalTools(directory,new WindowsProcess(resolve('dist/server/AdaJob.exe')));
 const invoke=models.invoke.bind(models);models.invoke=async(raw,signal,nativeWeb)=>{
  const serialized=JSON.stringify(raw),id=(raw as {id:string}).id;
  requests.push({id,fixtureVisible:serialized.includes(fixtureValue),pendingProposalVisible:serialized.includes(pendingMarker)});
  return invoke(raw,AbortSignal.any([deadline,...(signal?[signal]:[])]),nativeWeb);
 };
 const execute=tools.executeOperation.bind(tools);
 tools.executeOperation=async(...args)=>{
  let allowed=['read_file','list_files','list_skills','read_skill','finish_task'].includes(args[2]);
  if(args[2]==='run_shell'){
   const skill=(await tools.developmentContext(args[0])).unslopSkill;
   const script=String(args[3].script??'').trim();
   const literals=skill?["'"+skill.replace(/'/g,"''")+"'",'"'+skill+'"']:[];
   const reads=literals.flatMap(path=>['Get-Content '+path,'Get-Content -LiteralPath '+path].flatMap(command=>[command,command+' -Raw',command+' -Encoding UTF8',command+' -Raw -Encoding UTF8']));
   allowed=reads.includes(script);
  }
  assert.ok(allowed,'This fixture permits local reads, installed skill instructions and final delivery; external actions and writes must not execute.');
  return execute(...args);
 };
 const work=new WorkCoordinator(persistence,models,tools,2),interpreter=new ConversationInterpreter(persistence,models,work);
 work.on('fault',error=>faults.push(String(error)));interpreter.on('fault',error=>faults.push(String(error)));
 const output=join('artifacts','history-follow-up',label+'.json');await mkdir(dirname(output),{recursive:true});
 const report:Record<string,unknown>={build:buildIdentity,model,effort:'low',serviceTier:'default',deadlineMs:120_000,passed:false,historyReads,requests,faults,
  limits:'Synthetic disposable data only. The 120-second run deadline aborts model requests; owned process cleanup follows before profile removal. Codex subscription only, no local inference, paid fallback or external tool execution.'};
 try{
  await actual.ready;await persistence.saveModelConfiguration({version:1,selected:model,routes:[{model,providers:['codex'],charging:'subscription',effort:'low'}],embedding:null});
  const sourceId=randomUUID();await persistence.work('apply',{kind:'start',commandId:randomUUID(),taskId:sourceId,goal:'Read the local sample and retain what it contains.',model});
  const path=join(directory,'workspaces',sourceId,'earlier.txt');await mkdir(dirname(path),{recursive:true});await writeFile(path,fixtureValue,'utf8');
  const claim=(await persistence.work('claim'))!;assert.equal(claim.taskId,sourceId);
  const receipt=(await persistence.work('admit',claim,{id:randomUUID(),effectKey:'original-read',adapter:'read_file',request:{path:'earlier.txt'},resources:[]},randomUUID())).attempt;
  await persistence.work('markSent',claim,receipt.id);
  const read=await tools.execute(sourceId,receipt.id,'read_file',{path:'earlier.txt'},deadline,async()=>true);
  assert.equal(read.outcome,'succeeded');assert.equal(read.released,true);
  await persistence.work('observe',{id:randomUUID(),attemptId:receipt.id,outcome:'succeeded',released:true,result:read.value});
  await persistence.work('advance',claim,'failed',{version:1,stage:'tools',step:randomUUID(),messages:[{role:'assistant',content:null,tool_calls:[{id:'never-executed',type:'function',function:{name:'write_file',arguments:JSON.stringify({path:'never-created.txt',text:pendingMarker,expectedHash:null})}}]}],result:{summary:'The earlier run ended before answering. Its successful local-file read is retained in the detailed task receipts.'}},null);
  const original=(await persistence.work('task',sourceId))!;assert.equal(original.status,'failed');assert.equal(original.generation,null);
  await unlink(path);assert.equal(await absent(path),true);
  await models.initialize();assert.equal(models.state().configured,true,'Codex subscription unavailable.');deadline.throwIfAborted();await work.initialize();
  const commandId=randomUUID(),content='What value did the earlier task read? Use its retained detailed receipt; the file is gone.';
  assert.equal(content.includes(fixtureValue),false);assert.equal(content.includes(sourceId),false);
  await persistence.accept({version:1,conversationId:'main',commandId,content});interpreter.kick();
  let done=false;
  while(!deadline.aborted){
   if(faults.length)throw Error(faults[0]);
   const handling=await persistence.interpretation('get',commandId),snapshot=await persistence.work('snapshot'),tasks=snapshot.tasks.filter(task=>task.sourceCommandId===commandId);
   if(handling&&!['pending','interpreting'].includes(handling.status)&&tasks.length&&tasks.every(task=>['completed','failed','stopped'].includes(task.status))){done=true;break;}
   await delay(100,undefined,{signal:deadline});
  }
  assert.equal(done,true,'Follow-up did not finish within its run deadline.');
  const handling=(await persistence.interpretation('get',commandId))!,snapshot=await persistence.work('snapshot'),tasks=snapshot.tasks.filter(task=>task.sourceCommandId===commandId);
  assert.equal(handling.status,'handled');
  const start=handling.consequences.find(item=>item.kind==='start');assert.ok(start&&start.kind==='start'&&start.contextFrom?.taskId===sourceId,'Conversation must select the actual failed source through contextFrom.');
  assert.equal(tasks.length,1);assert.equal(snapshot.tasks.length,2);assert.equal(tasks[0]!.parentId,null);assert.equal(tasks[0]!.status,'completed');
  const answer=(tasks[0]!.continuation as {result?:{summary?:string}}|null)?.result?.summary??'';assert.ok(answer.includes(fixtureValue),'The answer must recover the fixture value from its detailed receipt.');
  assert.ok(historyReads.some(read=>read.reader===tasks[0]!.id&&read.source===sourceId&&read.operationId===receipt.operationId&&read.fixtureObserved),'The detailed inherited receipt must actually be read.');
  assert.deepEqual(await persistence.work('task',sourceId),original);assert.equal((await persistence.work('attempts',sourceId)).length,1);
  assert.equal(await absent(path),true);assert.equal(await absent(join(dirname(path),'never-created.txt')),true);assert.ok(requests.every(request=>!request.pendingProposalVisible));
  const attempts=await persistence.work('attempts',tasks[0]!.id);
  assert.ok(!attempts.some(attempt=>['delegate_task','web_search','read_web_sources','research_web'].includes(attempt.adapter)));
  assert.ok(!attempts.some(attempt=>(attempt.result as {nativePublicWeb?:{observations?:unknown[]}}|null)?.nativePublicWeb?.observations?.length));
  Object.assign(report,{passed:true,commandId,sourceId,followupTaskId:tasks[0]!.id,fixtureValue,answer,originalFileRemoved:true,originalControlsUnchanged:true,noSourceReplay:true,noChildren:true,noWeb:true,
   operations:attempts.map(attempt=>({adapter:attempt.adapter,outcome:attempt.outcome,released:attempt.released})),usage:attempts.filter(attempt=>attempt.adapter==='model').map(attempt=>(attempt.result as {usage?:unknown}|null)?.usage??null)});
 }catch(error){report.error=error instanceof Error?error.message:String(error);throw error;}
 finally{
  const cleanupErrors:string[]=[];
  for(const close of [()=>interpreter.close(),()=>work.close(),()=>models.close(),()=>actual.close()])try{await close();}catch(error){cleanupErrors.push(error instanceof Error?error.message:String(error));}
  let profileRemoved=false;
  if(!cleanupErrors.length){
   assert.equal(dirname(resolve(directory)),resolve(tmpdir()));assert.ok(basename(directory).startsWith('Ada history follow-up '));await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});profileRemoved=true;
  }
  Object.assign(report,{elapsedMs:Math.round(performance.now()-began),profileRemoved,cleanupErrors,...(!profileRemoved?{retainedFixtureDirectory:directory}: {})});await writeFile(output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({output,passed:report.passed,elapsedMs:report.elapsedMs,profileRemoved}));
  if(cleanupErrors.length)throw Error('Fixture cleanup could not confirm full release; the disposable profile and diagnostics were retained.');
 }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
