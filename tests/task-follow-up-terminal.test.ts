import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ConversationStore} from '../apps/server/src/store.ts';
import {openDatabase} from '../apps/server/src/security/database.ts';
import {parseModelRequest} from '../apps/server/src/models/request.ts';
import {conversationTasks,projectInheritedContext} from '../apps/server/src/work/follow-up.ts';
import {readContextJson,storeContextJson} from '../apps/server/src/context-storage.ts';

async function fixture(){
 const directory=await mkdtemp(join(tmpdir(),'Ada terminal follow-up ')),path=join(directory,'ada.sqlite'),store=new ConversationStore(path);
 return{store,path,async close(){store.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}};
}
function source(store:ConversationStore,status:'failed'|'stopped'|'completed',receiptText='Existing receipt only.'){
 const taskId=randomUUID();store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:'Inspect an earlier result.',model:'fixture'});
 const claim=store.work.claim()!;
 const receipt=store.work.admit(claim,{id:randomUUID(),effectKey:randomUUID(),adapter:'fixture-read',request:{},resources:[]},randomUUID()).attempt;
 store.work.observe({id:randomUUID(),attemptId:receipt.id,outcome:'succeeded',released:true,result:{verified:receiptText}});
 store.work.advance(claim,status==='stopped'?'waiting':status,{version:1,stage:'tools',step:randomUUID(),messages:[{role:'assistant',content:null,tool_calls:[{id:'never-executed',type:'function',function:{name:'write_file',arguments:'{"path":"pending.txt","text":"Never replay this proposal."}'}}]}],result:{summary:'Retained partial finding.'}},null);
 if(status==='stopped'){const task=store.work.task(taskId)!;store.work.apply({kind:'stop',commandId:randomUUID(),taskId,revision:task.revision});}
 return{task:store.work.task(taskId)!,receipt};
}
function followUp(store:ConversationStore,taskId:string,explicit=true){
 const content='Inspect the retained evidence from that earlier task.',commandId=randomUUID();
 store.accept({version:1,commandId,conversationId:'main',content,...(explicit?{targetTaskId:taskId}:{})});
 const request=parseModelRequest({id:randomUUID(),model:'fixture',messages:[{role:'user',content}]});store.interpretation.prepare(commandId,request);
 const task=store.work.task(taskId)!;
 const handling=store.interpretation.commit(commandId,request.id,[{kind:'start',goal:content,contextFrom:{taskId,revision:task.revision},span:{start:0,end:content.length,quote:content}}]);
 return store.work.task(handling.taskIds[0]!)!;
}

for(const status of ['failed','stopped'] as const)test(`explicit ${status} follow-up reads retained receipts without resuming or replaying partial proposals`,async()=>{
 const f=await fixture();try{
  const original=source(f.store,status),next=followUp(f.store,original.task.id);
  assert.deepEqual(f.store.work.task(original.task.id),original.task);
  const state=next.continuation as {messages:[]};
  const context=JSON.parse(String(f.store.work.resolveTaskContext(next.id,state.messages)[0]!.content));
  assert.equal(context.previousTaskContext.sourceStatus,status);assert.equal(context.previousTaskContext.partial,true);
  assert.deepEqual(context.previousTaskContext.messages,[]);assert.equal(context.priorActionsAlreadyExecuted,false);assert.equal(context.sourceExecutionStateInherited,false);
  assert.ok(context.previousTaskContext.qualifications.length);assert.ok(!JSON.stringify(context).includes('Never replay this proposal.'));
  const page=f.store.work.history(next.id,{taskId:original.task.id,operationId:original.receipt.operationId});assert.equal(page.kind,'evidence');if(page.kind==='evidence')assert.ok(page.content.includes('Existing receipt only.'));
 }finally{await f.close();}
});

test('five delivered terminal outcomes support ordinary recent follow-ups while undelivered and active sources stay ineligible',async()=>{
 const f=await fixture();try{
  const failed=source(f.store,'failed'),stopped=source(f.store,'stopped'),undelivered=source(f.store,'failed');
  const db=openDatabase(f.path);try{
   for(const [index,item] of [failed,stopped].entries())db.prepare("UPDATE task SET continuation=json_set(continuation,'$.answerDelivery.at','2000-01-01T00:00:00Z','$.answerDelivery.sequence',?) WHERE task_id=?").run(index+1,item.task.id);
   db.prepare("UPDATE task SET continuation=json_remove(continuation,'$.answerDelivery') WHERE task_id=?").run(undelivered.task.id);
   const candidates=conversationTasks(db,null,new Date().toISOString()).filter(task=>task.reusableContext);assert.deepEqual(new Set(candidates.map(task=>task.id)),new Set([failed.task.id,stopped.task.id]));
  }finally{db.close();}
  const next=followUp(f.store,failed.task.id,false);assert.equal(f.store.work.history(next.id,{taskId:failed.task.id}).kind,'index');
  const check=openDatabase(f.path);try{assert.equal(conversationTasks(check,next.id,new Date().toISOString()).find(task=>task.id===next.id)!.reusableContext,false);}finally{check.close();}
  assert.throws(()=>followUp(f.store,undelivered.task.id,false),/outside the last five/);
 }finally{await f.close();}
});

test('inherited history is capped before a later resumed source adds operations or retries',async()=>{
 const f=await fixture();try{
  const original=source(f.store,'failed'),next=followUp(f.store,original.task.id);
  f.store.work.apply({kind:'resume',commandId:randomUUID(),taskId:original.task.id,revision:original.task.revision});
  const claim=f.store.work.claim([next.id])!;assert.equal(claim.taskId,original.task.id);
  const newer=f.store.work.admit(claim,{id:randomUUID(),effectKey:randomUUID(),adapter:'fixture-read',request:{},resources:[]},randomUUID()).attempt;
  f.store.work.observe({id:randomUUID(),attemptId:newer.id,outcome:'succeeded',released:true,result:{verified:'Later work is outside the grant.'}});
  const db=openDatabase(f.path);try{
   // A later journal attempt must not hide the attempt captured by the grant.
   db.prepare("INSERT INTO operation_attempt(attempt_id,operation_id,attempt_number,outcome,admitted_at,sent_at,ended_at,released,result) VALUES(?,?,2,'succeeded',?,?,?,1,?)").run(randomUUID(),original.receipt.operationId,new Date().toISOString(),new Date().toISOString(),new Date().toISOString(),JSON.stringify({verified:'A later retry is outside the grant.'}));
  }finally{db.close();}
  const index=f.store.work.history(next.id,{taskId:original.task.id});assert.equal(index.kind,'index');if(index.kind==='index')assert.deepEqual(index.operations.map(item=>item.attemptId),[original.receipt.id]);
  const page=f.store.work.history(next.id,{taskId:original.task.id,operationId:original.receipt.operationId});assert.equal(page.kind,'evidence');if(page.kind==='evidence'){assert.ok(page.content.includes('Existing receipt only.'));assert.ok(!page.content.includes('later retry'));}
  assert.throws(()=>f.store.work.history(next.id,{taskId:original.task.id,operationId:newer.operationId}),/not part of this task/);
 }finally{await f.close();}
});

test('deletion dependencies grant no history and either erased endpoint revokes an inherited grant',async()=>{
 const f=await fixture();try{
  const original=source(f.store,'failed'),unrelated=source(f.store,'completed'),next=followUp(f.store,original.task.id);
  const db=openDatabase(f.path);try{db.prepare('INSERT OR IGNORE INTO task_context_dependency VALUES(?,?)').run(next.id,unrelated.task.id);}finally{db.close();}
  assert.throws(()=>f.store.work.history(next.id,{taskId:unrelated.task.id}),/inherited source/);
  for(const erased of [original.task.id,next.id]){
   const check=openDatabase(f.path);try{check.prepare('INSERT INTO erased_task VALUES(?)').run(erased);}finally{check.close();}
   assert.throws(()=>f.store.work.history(next.id,{taskId:original.task.id}),/inherited source|deleted context/);
   const reset=openDatabase(f.path);try{reset.prepare('DELETE FROM erased_task WHERE task_id=?').run(erased);}finally{reset.close();}
  }
  assert.equal(f.store.work.task(original.task.id)!.intent,original.task.intent);
 }finally{await f.close();}
});

test('legacy inherited grants remain readable only while their source revision is unchanged',async()=>{
 const f=await fixture();try{
  const original=source(f.store,'completed'),next=followUp(f.store,original.task.id);
  const db=openDatabase(f.path);try{db.transaction(()=>{
   const row=db.prepare("SELECT d.hash,d.bytes FROM context_reference r JOIN context_document d ON d.hash=r.document WHERE r.kind='task-context' AND r.owner=?").get(next.id) as {hash:string;bytes:number};
   const snapshot=JSON.parse(readContextJson(db,JSON.stringify({$adaContext:{version:1,...row}})));delete snapshot.maximumAttemptRowid;
   storeContextJson(db,'task-context',next.id,JSON.stringify(snapshot));
  })();}finally{db.close();}
  assert.equal(f.store.work.history(next.id,{taskId:original.task.id}).kind,'index');
  f.store.work.apply({kind:'pause',commandId:randomUUID(),taskId:original.task.id,revision:original.task.revision});
  assert.throws(()=>f.store.work.history(next.id,{taskId:original.task.id}),/inherited source/);
 }finally{await f.close();}
});

for(const status of ['failed','stopped'] as const)test(`large ${status} Unicode context projects without losing qualifications or bounded historical recovery`,async()=>{
 const f=await fixture();try{
  const receiptText='Existing receipt only.'+'β🧭'.repeat(7000),original=source(f.store,status,receiptText);
  const long='ação 🧭 日本語 '.repeat(12_000),db=openDatabase(f.path);try{db.prepare("UPDATE task SET continuation=json_set(continuation,'$.result.summary',?) WHERE task_id=?").run(long,original.task.id);}finally{db.close();}
  const next=followUp(f.store,original.task.id),state=next.continuation as {messages:[]};
  const canonical=f.store.work.resolveTaskContext(next.id,state.messages)[0]!,before=JSON.stringify(canonical);
  const projected=projectInheritedContext(canonical,1800),view=JSON.parse(String(projected.content));
  assert.ok(Buffer.byteLength(String(projected.content))<=1800);assert.equal(view.priorActionsAlreadyExecuted,false);
  assert.equal(view.previousTaskContext.sourceStatus,status);assert.equal(view.previousTaskContext.partial,true);assert.ok(view.previousTaskContext.qualifications.length);
  assert.deepEqual(view.previousTaskContext.messages,[]);assert.deepEqual(view.retrieval,{tool:'read_task_history',taskId:original.task.id});
  assert.ok(!/[\uD800-\uDBFF]$/.test(view.previousTaskContext.result.summary));assert.equal(JSON.stringify(canonical),before);assert.equal(JSON.stringify(f.store.work.resolveTaskContext(next.id,state.messages)[0]),before);
  const page=f.store.work.history(next.id,{taskId:original.task.id,operationId:original.receipt.operationId});assert.equal(page.kind,'evidence');if(page.kind==='evidence'){
   assert.notEqual(page.nextOffset,null);let content=page.content,offset=page.nextOffset;
   while(offset!==null){const part=f.store.work.history(next.id,{taskId:original.task.id,operationId:original.receipt.operationId,offset,hash:page.hash});assert.equal(part.kind,'evidence');if(part.kind!=='evidence')throw Error('Missing historical evidence page.');assert.ok(!/^[\uDC00-\uDFFF]/.test(part.content));content+=part.content;offset=part.nextOffset;}
   assert.equal(JSON.parse(content).result.verified,receiptText);
  }
 }finally{await f.close();}
});
