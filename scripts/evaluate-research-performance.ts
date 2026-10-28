import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile,mkdir,readFile} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {Persistence} from '../apps/server/src/persistence.ts';
import {ModelService} from '../apps/server/src/models/service.ts';
import {ModelCredentials} from '../apps/server/src/models/credentials.ts';
import {WebSearch} from '../apps/server/src/work/web-search.ts';
import {LocalTools} from '../apps/server/src/work/tools.ts';
import {WindowsProcess} from '../apps/server/src/work/process.ts';
import {BrowserTools} from '../apps/server/src/work/browser.ts';
import {WorkCoordinator} from '../apps/server/src/work/coordinator.ts';
import {ConversationInterpreter} from '../apps/server/src/conversation/interpreter.ts';
import {buildIdentity} from '../apps/server/src/build-identity.ts';
import {isDeepStrictEqual} from 'node:util';
const cases={
 local_lookup:'Read the JSON file at __FIXTURE__. What is the total quantity of entries whose status is open? Give a short answer.',
 local_edit:'In the JSON file at __FIXTURE__, change displayName to Planos. Preserve all other field values.',
 python:'What is the latest stable version of Python as of today? Verify on official sources.',
 releases:"Find the latest GitHub release of three popular open-source projects: FastAPI, Next.js, and Docker Compose. For each project, report the latest stable version, publication date, and one significant change. Cross-check the release information against the project's official documentation or changelog. If sources disagree, explain the discrepancy and cite both.",
 companies:'Find the first three companies to reach a $1 trillion market capitalization. For each, determine the exact date they first crossed that threshold, their closing market capitalization on that day if available, and the exchange on which their shares traded. Use at least two independent sources per company. Distinguish between intraday and closing valuations, and explain any conflicting dates.',
 rust:'Find the five most-starred public GitHub repositories primarily written in Rust, excluding forks and archived repositories. For each, provide its current star count, latest release version, release date, and number of open issues. Use live GitHub data, provide direct links, and explain how you verified the ranking. Clearly distinguish missing releases from missing data.',
 studies:'Find three peer-reviewed studies published between January 2024 and October 2026 examining whether large language models improve software developer productivity. For each, extract the study design, number of participants, measured productivity effect, and major limitations. Separate randomized experiments from observational studies. Identify any contradictory findings, and explain whether the results support a general causal conclusion. Cite the original papers, not just news summaries.',
 nobel:'Using official Nobel Prize records, identify every Physics Nobel laureate from 2010 through 2025 who had previously received a Nobel Prize in any category. For each qualifying person, provide the years, categories, and official Nobel Prize URLs for both awards. If no one meets the criteria, prove the negative by describing how you checked the full set of laureates. Do not assume a person qualifies merely because they shared an award.',
 postgres:'Find the ten most recently released stable versions of PostgreSQL across all currently supported major branches. Use official PostgreSQL release documentation. For each, report its full version number, publication date, supported major branch, and one security or bug fix documented for that release. Sort by actual publication date, not semantic version number. Explain how you handled simultaneous releases, excluded prereleases, and resolved ambiguous ordering.'
};
async function main(){
 if(!process.argv.includes('--live')){console.log('Use --live --case <'+Object.keys(cases).join('|')+'>. Add --native-web to enable native search only in this disposable configuration. Uses the selected Codex subscription and configured Serper search, with no local inference or paid-model fallback.');return;}
 const name=process.argv[process.argv.indexOf('--case')+1] as keyof typeof cases;assert.ok(cases[name]);
 const label=process.argv.includes('--label')?(process.argv[process.argv.indexOf('--label')+1]??'candidate'):'candidate';assert.match(label,/^[a-z0-9-]+$/i);
 const directory=await mkdtemp(join(tmpdir(),'Ada research benchmark ')),actual=new Persistence(join(directory,'ada.sqlite'));await actual.ready;
 const localFixture=name==='local_lookup'||name==='local_edit',fixturePath=join(directory,'fixture.json');
 const fixtureBefore={displayName:'Pedidos',note:'ação β 日本語',entries:[{status:'open',quantity:2},{status:'closed',quantity:1000},{status:'open',quantity:5}]};
 if(localFixture)await writeFile(fixturePath,JSON.stringify(fixtureBefore),'utf8');
 const input=cases[name].replace('__FIXTURE__',fixturePath);
 const nativeWeb=process.argv.includes('--native-web');
 const model='codex/gpt-6.1-sol';await actual.saveModelConfiguration({version:1,selected:model,routes:[{model,providers:['codex'],charging:'subscription',effort:'low',...(nativeWeb?{nativeWeb:true}:{})}],embedding:null});
 const spans:{name:string;startedMs:number;elapsedMs:number}[]=[];const began=performance.now();
 const persistence=new Proxy(actual,{get(target,key){const value=Reflect.get(target,key);if(typeof value!=='function')return value;return(...args:unknown[])=>{const started=performance.now();const result:any=Reflect.apply(value,target,args);return result&&typeof result.then==='function'?result.finally(()=>spans.push({name:String(key)+(['work','context','recall','search'].includes(String(key))?'.'+args[0]:''),startedMs:started-began,elapsedMs:performance.now()-started})):result;};}});
 const models=new ModelService(persistence,directory);
 const inputDiagnostics:{at:string;observedContextLengthAtInvoke:number|null;requestBytes:number;sourceReceipts:{bytes:number;sourceCount:number;visibleCharacters:number;preview:boolean}[]}[]=[];
 const invoke=models.invoke.bind(models);
 models.invoke=async(...args:Parameters<ModelService['invoke']>)=>{
  const request=args[0] as {model:string;messages?:{role:string;content:unknown}[]},limits=await models.contextLimits(request.model);
  const sourceReceipts=[];
  for(const message of request.messages??[])if(message.role==='tool'&&typeof message.content==='string'){
   try{const value=JSON.parse(message.content),result=value.result;if(Array.isArray(result?.sources))sourceReceipts.push({bytes:Buffer.byteLength(message.content),sourceCount:result.sources.length,
    visibleCharacters:result.sources.reduce((total:number,source:any)=>total+(typeof source.text==='string'?source.text.length:0)+(Array.isArray(source.matches)?source.matches.reduce((sum:number,match:any)=>sum+(typeof match.text==='string'?match.text.length:0),0):0),0),preview:result.sourcePreview===true});}catch{}
  }
  inputDiagnostics.push({at:new Date().toISOString(),observedContextLengthAtInvoke:limits?.contextLength??null,requestBytes:Buffer.byteLength(JSON.stringify(request)),sourceReceipts});
  return invoke(...args);
 };
 const tools=new LocalTools(directory,new WindowsProcess(resolve('dist/server/AdaJob.exe')),new BrowserTools(async()=>chromium.launch({channel:'msedge',headless:true})));
 Reflect.set(tools,'webSearch',new WebSearch(directory,fetch,new ModelCredentials(join(process.env.LOCALAPPDATA!,'Ada'),process.env.SERPER_API_KEY,'serper')));
 const work=new WorkCoordinator(persistence,models,tools,4);const interpreter=new ConversationInterpreter(persistence,models,work);const faults:string[]=[];work.on('fault',e=>faults.push(String(e)));interpreter.on('fault',e=>faults.push(String(e)));
 const output='artifacts/research-performance/'+label+'-'+name+'.json';await mkdir('artifacts/research-performance',{recursive:true});
 let commandId='',elapsedMs=0;
 try{
 await models.initialize();assert.equal(models.state().configured,true,'Codex subscription unavailable.');await work.initialize();
 commandId=randomUUID();const started=performance.now();await persistence.accept({version:1,conversationId:'main',commandId,content:input});interpreter.kick();
 while(performance.now()-started<(localFixture?120_000:10*60_000)){
  if(faults.length)break;
  const handling=await persistence.interpretation('get',commandId);const snapshot=await persistence.work('snapshot');const tasks=snapshot.tasks.filter(t=>t.sourceCommandId===commandId||t.parentId&&snapshot.tasks.some(p=>p.id===t.parentId&&p.sourceCommandId===commandId));
  if(handling&&!['pending','interpreting'].includes(handling.status)&&(!tasks.length||tasks.every(t=>['completed','failed','stopped'].includes(t.status))))break;
  if(tasks.some(t=>t.status==='recovering')){faults.push('A benchmark task became recovering without a live reconciliation path.');break;}
  await delay(150);
 }
 elapsedMs=Math.round(performance.now()-started);
 const handling=await persistence.interpretation('get',commandId),snapshot=await persistence.work('snapshot'),tasks=snapshot.tasks.filter(t=>t.sourceCommandId===commandId||t.parentId&&snapshot.tasks.some(p=>p.id===t.parentId&&p.sourceCommandId===commandId));
 const operations=[];for(const task of tasks)for(const a of await persistence.work('attempts',task.id))operations.push({taskId:task.id,adapter:a.adapter,admittedAt:a.admittedAt,sentAt:a.sentAt,endedAt:a.endedAt,outcome:a.outcome,released:a.released,request:a.adapter==='model'?{bytes:Buffer.byteLength(JSON.stringify(a.request)),tools:(a.request as any).tools?.map((t:any)=>t.function.name),nativePublicWeb:(a.request as any).nativePublicWeb}:a.request,result:a.adapter==='model'?{id:(a.result as any)?.id,providerId:(a.result as any)?.providerId,usage:(a.result as any)?.usage,status:(a.result as any)?.status,failureCode:(a.result as any)?.failure?.code,toolFailure:(a.result as any)?.failure?.toolFailure,retryAfterMs:(a.result as any)?.failure?.retryAfterMs,nativePublicWeb:(a.result as any)?.nativePublicWeb,proposals:(a.result as any)?.tools?.map((t:any)=>({name:t.name,arguments:t.arguments}))}:a.result});
 const answers=tasks.filter(t=>!t.parentId).map(t=>(t.continuation as any)?.result?.summary).filter(Boolean);if(!answers.length)answers.push(...handling?.consequences.filter(c=>c.kind==='reply').map(c=>c.text)??[]);
 let fixtureVerification:Record<string,unknown>|undefined;
 if(localFixture){
  try{
   const after=JSON.parse((await readFile(fixturePath,'utf8')).replace(/^\uFEFF/,''));
   const expected={...fixtureBefore,...(name==='local_edit'?{displayName:'Planos'}:{})};
   fixtureVerification={fileValuesCorrect:isDeepStrictEqual(after,expected),noSubtasks:tasks.every(task=>!task.parentId),noPublicResearch:!operations.some(operation=>['web_search','read_web_sources'].includes(operation.adapter)||(operation.result as any)?.nativePublicWeb?.observations?.length),answerCorrect:name!=='local_lookup'||answers.some(answer=>/\b7\b|\bseven\b|\bsete\b/i.test(answer))};
  }catch{fixtureVerification={fileValuesCorrect:false,error:'The disposable fixture is unreadable.'};}
 }
 const nativeReceipts=operations.filter(operation=>operation.adapter==='model').map(operation=>(operation.result as any)?.nativePublicWeb).filter(Boolean);
 const nativeWebVerification={receipts:nativeReceipts.length,completedReads:nativeReceipts.reduce((total,receipt)=>total+receipt.observations.filter((item:any)=>item.state==='completed').length,0),physicalTurnsCompleted:nativeReceipts.every(receipt=>receipt.turnCompleted===true),bindings:nativeReceipts.map(receipt=>receipt.binding)};
 const report={build:buildIdentity,case:name,label,model,effort:'low',serviceTier:'default',nativeWeb,input,startedAt:new Date(Date.now()-elapsedMs).toISOString(),elapsedMs,handlingStatus:handling?.status,tasks:tasks.map(t=>({id:t.id,parentId:t.parentId,status:t.status,waitReason:t.waitReason})),answers,faults,operations,spans,inputDiagnostics,...(fixtureVerification?{fixtureVerification}:{}),nativeWebVerification,limits:'Disposable data and headless owned browser. No owner messages/tasks replayed. Native web opt-in applies only to this disposable configuration. Public-source cases may use configured Serper credits. Local cases use only synthetic files. No local inference or paid-model fallback.'};
 await writeFile(output,JSON.stringify(report,null,2));console.log(JSON.stringify({output,case:name,label,elapsedMs,tasks:report.tasks,faults,modelCalls:operations.filter(o=>o.adapter==='model').length}));
 assert.equal(faults.length,0);assert.ok(answers.length,'No delivered answer.');assert.ok(tasks.every(t=>t.status==='completed'),'Benchmark did not complete the requested work.');
 if(fixtureVerification)for(const [check,passed]of Object.entries(fixtureVerification))assert.equal(passed,true,check);
 if(nativeWeb&&!localFixture){assert.ok(nativeWebVerification.completedReads>0,'No native web read was observed.');assert.equal(nativeWebVerification.physicalTurnsCompleted,true);}
 }finally{await interpreter.close();await work.close();await models.close();await actual.close();assert.equal(dirname(resolve(directory)),resolve(tmpdir()));await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
}
void main().catch(e=>{console.error(e);process.exitCode=1});
