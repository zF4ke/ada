import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
import {ModelService,defaultConfiguration,validateConfiguration} from '../apps/server/src/models/service.ts';
import {ModelCredentials} from '../apps/server/src/models/credentials.ts';
import {Persistence} from '../apps/server/src/persistence.ts';
import type {ResearchWebRequest,ResearchWebResult,ResearchWebRoute} from '../apps/server/src/codex/public-web.ts';
import {CodexPublicWebError,CodexPublicWebReleaseError} from '../apps/server/src/codex/public-web.ts';
import {requiresStandaloneOperation} from '../apps/server/src/work/operation-policy.ts';
import {LocalTools} from '../apps/server/src/work/tools.ts';
import {memoryReviewAdapters} from '../apps/server/src/knowledge/review-jobs.ts';
import {ConversationStore} from '../apps/server/src/store.ts';
import Database from 'better-sqlite3';

const model='codex/gpt-6.1-sol';
const configuration=()=>validateConfiguration({...defaultConfiguration(),selected:model,routes:[{model,providers:['codex'],charging:'subscription',effort:'low'}]});
const report=():ResearchWebResult=>({kind:'derived_public_web_research',status:'completed',answer:'A derived report, not publisher text.',sources:[{url:'https://example.org/source',title:'Synthetic source'}],observations:[],model:'gpt-6.1-sol',effort:'low',serviceTier:'default',receivedAt:new Date().toISOString(),qualifications:['Exact text requires a separate source read.'],truncated:false,usage:{inputTokens:12,outputTokens:8,totalTokens:20,billing:'subscription',cost:null,accounting:'unknown'},binding:{accountIdentity:'a'.repeat(64),catalogIdentity:'b'.repeat(64),codexVersion:'0.164.0'}});
async function fixture(run:(route:ResearchWebRoute,request:ResearchWebRequest,signal:AbortSignal)=>Promise<ResearchWebResult>){
 const directory=await mkdtemp(join(tmpdir(),'Ada derived research ')),persistence=new Persistence(join(directory,'ada.sqlite'));await persistence.ready;
 const service=new ModelService(persistence,directory,undefined,undefined,new ModelCredentials(directory,''),undefined,undefined,undefined,{run});
 const state={available:true,catalog:1,quotaExhausted:false};
 const metadata=()=>({id:model,name:'Fixture',observedAt:new Date().toISOString(),modalities:['text'],intelligence:null,endpoints:[{provider:'codex',name:'Fixture',contextLength:state.catalog,price:{input:null,output:null,baseFree:false,other:{}}}]});
 Reflect.set(service,'configuration',configuration());
 Reflect.set(service,'codex',{state:()=>({available:state.available}),configured:(id:string)=>id===model,read:()=>[state.available?metadata():{...metadata(),endpoints:[],error:'Quota unavailable'}],publicationMetadata:()=>{if(!state.available&&!state.quotaExhausted)throw Error('Unavailable');return metadata();},admit:async()=>{if(!state.available)throw Error('Unavailable');},adapter:{close:async()=>{}}});
 return{directory,persistence,service,state,async close(){await service.close();await persistence.close();assert.equal(dirname(resolve(directory)),resolve(tmpdir()));assert.ok(basename(directory).startsWith('Ada derived research '));await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}};
}

test('derived research uses the task route, records subscription usage, and refuses replay',async()=>{
 let calls=0;
 const f=await fixture(async(route,request)=>{calls++;assert.deepEqual(route,{model:'gpt-6.1-sol',effort:'low',serviceTier:'default'});assert.equal(request.question,'Compare two public sources.');return report();});
 try{
  assert.equal(f.service.researchWebAvailable('unconfigured'),false);
  await assert.rejects(f.service.prepareResearchWeb('unconfigured'));
  const binding=await f.service.prepareResearchWeb(model),id=randomUUID(),request={question:'Compare two public sources.'};
  const result=await f.service.researchWeb(id,binding,request,new AbortController().signal,async()=>{});assert.equal(result.kind,'derived_public_web_research');
  const attempt=await f.persistence.modelAttempt(id);assert.equal(attempt?.status,'complete');assert.deepEqual(attempt?.usage,report().usage);assert.equal(attempt?.route?.configuration.model,model);
  assert.equal(attempt?.text,'','The operation observation owns the only retained report body.');
  await assert.rejects(f.service.researchWeb(id,binding,request,new AbortController().signal,async()=>{}),/already exists/);assert.equal(calls,1);
 }finally{await f.close();}
});

test('derived research delivers an authorized report that consumes the last quota but rejects another dispatch',async()=>{
 let calls=0;const f=await fixture(async()=>{calls++;f.state.available=false;f.state.quotaExhausted=true;f.service.emit('configuration');return report();});
 try{
  const binding=await f.service.prepareResearchWeb(model),id=randomUUID();
  const result=await f.service.researchWeb(id,binding,{question:'Read public evidence.'},new AbortController().signal,async()=>{});assert.equal(result.answer,report().answer);
  f.service.assertResearchWebRoute(binding);assert.equal(f.service.researchWebAvailable(model),false);
  const retained=await f.persistence.modelAttempt(id);assert.equal(retained?.status,'complete');assert.deepEqual(retained?.usage,report().usage);
  await assert.rejects(f.service.prepareResearchWeb(model),/unavailable/);
  await assert.rejects(f.service.researchWeb(randomUUID(),binding,{question:'Another read.'},new AbortController().signal,async()=>{}),/unavailable/);assert.equal(calls,1);
 }finally{await f.close();}
});

test('derived research is standalone and tool arguments cannot supply route or model overrides',async()=>{
 assert.equal(requiresStandaloneOperation('research_web'),true);
 assert.equal(memoryReviewAdapters.has('research_web'),false,'Automatic review cannot bypass its model-call budget through research.');
 const directory=await mkdtemp(join(tmpdir(),'Ada derived research schema '));const tools=new LocalTools(directory);
 try{
  for(const extra of [{model:'other'},{serviceTier:'priority'},{researchRoute:{model:'other'}},{configuration:{}}])await assert.rejects(tools.prepare(randomUUID(),'research_web',{question:'Read public evidence.',...extra}),/does not match/);
 }finally{await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

test('derived research discards a completed helper answer when its post-read authorization fails',async()=>{
 const f=await fixture(async()=>report());let fences=0;
 try{
  const binding=await f.service.prepareResearchWeb(model),id=randomUUID();
  await assert.rejects(f.service.researchWeb(id,binding,{question:'Read public evidence.'},new AbortController().signal,async()=>{if(++fences===2)throw Error('Selected evidence was erased.');}),/erased/);
  const attempt=await f.persistence.modelAttempt(id);assert.equal(attempt?.status,'failed');assert.equal(attempt?.text,'');assert.equal(attempt?.continuation,undefined);assert.deepEqual(attempt?.usage,report().usage);
 }finally{await f.close();}
});

test('derived research preserves release uncertainty and known accounting without publishing report content',async()=>{
 const failure=new CodexPublicWebReleaseError(report().usage),f=await fixture(async()=>{throw failure;});
 try{
  const binding=await f.service.prepareResearchWeb(model),id=randomUUID();
  await assert.rejects(f.service.researchWeb(id,binding,{question:'Read public evidence.'},new AbortController().signal,async()=>{}),error=>error===failure);
  const attempt=await f.persistence.modelAttempt(id);assert.equal(attempt?.status,'failed');assert.equal(attempt?.text,'');assert.deepEqual(attempt?.usage,report().usage);
 }finally{await f.close();}
});

for(const known of [true,false])test(`derived research retains ${known?'known':'unknown'} subscription usage from an ordinary failed helper`,async()=>{
 const usage=known?report().usage:{inputTokens:null,outputTokens:null,totalTokens:null,billing:'subscription' as const,cost:null,accounting:'unknown' as const};
 const failure=new CodexPublicWebError('The research turn failed.',usage),f=await fixture(async()=>{throw failure;});
 try{
  const binding=await f.service.prepareResearchWeb(model),id=randomUUID();
  await assert.rejects(f.service.researchWeb(id,binding,{question:'Read public evidence.'},new AbortController().signal,async()=>{}),error=>error===failure);
  const attempt=await f.persistence.modelAttempt(id);assert.equal(attempt?.status,'failed');assert.equal(attempt?.text,'');assert.deepEqual(attempt?.usage,usage);
 }finally{await f.close();}
});

for(const control of ['stop','erase'] as const)test(`guarded research observation transaction refuses ${control} between the last check and publication`,async()=>{
 const directory=await mkdtemp(join(tmpdir(),'Ada research publication ')),path=join(directory,'ada.sqlite'),store=new ConversationStore(path),db=new Database(path);
 try{
  const source=store.knowledge.capture({id:randomUUID(),causeId:randomUUID(),source:{kind:'source',origin:'owner',text:'Synthetic selected evidence.'}});
  const taskId=randomUUID();store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:'Research public evidence.',model});const claim=store.work.claim()!;
  const offer=store.context.offer(taskId,claim.revision,{text:'',directIds:[source.recordId]});const activation=store.context.accept(taskId,{offerId:offer.id,selections:[...offer.candidates.guidance,...offer.candidates.candidates].map(x=>({recordId:x.record.recordId,revisionId:x.record.revisionId,purpose:'Synthetic selected evidence.'})),exclusions:[],reviews:offer.changes.map(x=>({sequence:x.sequence,disposition:'applicable' as const,reason:'Fixture.'})),gaps:[]});
  const id=randomUUID();store.work.admit(claim,{id:randomUUID(),effectKey:randomUUID(),adapter:'research_web',request:{question:'Read public evidence.'},resources:[],activationId:activation.id},id);store.work.markSent(claim,id);
  if(control==='stop')store.work.apply({kind:'stop',commandId:randomUUID(),taskId,revision:claim.revision});
  else db.prepare('UPDATE payload SET deleted_at=?,inline_text=NULL,asset_path=NULL WHERE payload_id=(SELECT content_payload_id FROM knowledge_revision WHERE revision_id=?)').run(new Date().toISOString(),source.revisionId);
  assert.throws(()=>store.work.observe({id:randomUUID(),attemptId:id,outcome:'succeeded',released:true,result:{answer:'Late derived answer.'}},claim));
  assert.equal(store.work.attempt(id)?.outcome,'pending');assert.equal(store.work.attempt(id)?.result,null);
  store.work.observe({id:randomUUID(),attemptId:id,outcome:'cancelled',released:true,result:{discarded:true}});assert.equal(store.work.attempt(id)?.released,true);
 }finally{db.close();store.close();await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});

for(const change of ['route','catalog','stop'] as const)test(`derived research suppresses a late report after ${change} changes while retaining known usage`,async()=>{
 let started!:()=>void,finish!:()=>void;const entered=new Promise<void>(resolve=>started=resolve),release=new Promise<void>(resolve=>finish=resolve);
 const f=await fixture(async()=>{started();await release;return report();});
 try{
  const binding=await f.service.prepareResearchWeb(model),id=randomUUID(),controller=new AbortController();
  const running=f.service.researchWeb(id,binding,{question:'Read public evidence.'},controller.signal,async()=>{});const rejected=assert.rejects(running);await entered;
  if(change==='route'){const changed=configuration();changed.routes[0]!.effort='high';Reflect.set(f.service,'configuration',changed);f.service.emit('configuration');}
  else if(change==='catalog')f.state.catalog++;
  else controller.abort();
  finish();await rejected;
  const attempt=await f.persistence.modelAttempt(id);assert.equal(attempt?.status,change==='catalog'?'failed':'interrupted');assert.equal(attempt?.text,'');assert.deepEqual(attempt?.usage,report().usage);
 }finally{finish();await f.close();}
});
