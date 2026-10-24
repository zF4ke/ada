import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConversationStore } from '../apps/server/src/store.ts';
import { openDatabase } from '../apps/server/src/security/database.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { fitTaskContext } from '../apps/server/src/work/context-projection.ts';
import { conversationTasks } from '../apps/server/src/work/follow-up.ts';

test('a conversation follow-up reuses completed context without resuming or replacing the original task',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'Ada task follow-up ')),store=new ConversationStore(join(directory,'ada.sqlite'));
 try{
  const taskId=randomUUID();store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:'Calculate the total.',model:'fixture'});
  const claim=store.work.claim()!;
  const observation=store.work.admit(claim,{id:randomUUID(),effectKey:randomUUID(),adapter:'fixture-read',request:{source:'Original retained evidence'},resources:[]},randomUUID()).attempt;
  store.work.observe({id:randomUUID(),attemptId:observation.id,outcome:'succeeded',released:true,result:{total:42}});
  store.work.advance(claim,'completed',{version:1,stage:'tools',step:randomUUID(),messages:[{role:'tool',tool_call_id:'old',content:'Verified total: 42. Do not recalculate.'}],result:{summary:'The total is 42.',files:[]}},null);
  const original=store.work.task(taskId)!;
  const content='What is that per person?',commandId=randomUUID();store.accept({version:1,commandId,conversationId:'main',content});
  const request=parseModelRequest({id:randomUUID(),model:'fixture',messages:[{role:'user',content}]});store.interpretation.prepare(commandId,request);
  const result=store.interpretation.commit(commandId,request.id,[{kind:'start',goal:'Explain the total per person.',contextFrom:{taskId,revision:original.revision},span:{start:0,end:content.length,quote:content}}]);
  assert.equal(result.taskIds.length,1);assert.notEqual(result.taskIds[0],taskId);
  assert.deepEqual(store.work.task(taskId),original,'The original answer and controls must remain intact.');
  const next=store.work.task(result.taskIds[0]!)!,state=next.continuation as {messages:[]};
  const history=store.work.resolveTaskContext(next.id,state.messages);
  assert.ok(JSON.stringify(history).includes('Verified total: 42. Do not recalculate.'));
  assert.ok(JSON.stringify(history).includes('historical_evidence'));
  assert.ok(JSON.stringify(next.continuation).length<500,'Keep a shared snapshot reference instead of copying history into task state.');
  const db=openDatabase(join(directory,'ada.sqlite'));
  try{assert.equal((db.prepare("SELECT count(*) n FROM context_reference WHERE kind='task-context'").get() as {n:number}).n,1);}finally{db.close();}
  assert.equal(store.work.history(next.id,{taskId}).kind,'index');
  assert.throws(()=>store.work.history(next.id,{taskId:randomUUID()}),/inherited source/);
  const followupClaim=store.work.claim()!;
  store.work.advance(followupClaim,'waiting',{version:1,stage:'model',step:randomUUID(),messages:[{role:'user',content:JSON.stringify({workingContext:{sourceTaskId:taskId,operationId:observation.operationId}})}]},'Fixture handoff retained the source reference.');
  const receipt=store.work.history(next.id,{taskId,operationId:observation.operationId});
  assert.equal(receipt.kind,'evidence');
  if(receipt.kind==='evidence')assert.ok(receipt.content.includes('"total":42'),'Exact original evidence must remain accessible after working-context compaction.');
 }finally{store.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
});

test('old completions remain reusable without a time limit, and stale selections roll back task creation',async()=>{
 for(const mode of ['aged','target','stale','fresh'] as const){
  const directory=await mkdtemp(join(tmpdir(),'Ada follow-up routing ')),path=join(directory,'ada.sqlite'),store=new ConversationStore(path);
  try{
   const taskId=randomUUID();store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:'An older but similarly named investigation.',model:'fixture'});
   const claim=store.work.claim()!;store.work.advance(claim,'completed',{version:1,stage:'tools',step:randomUUID(),messages:[],result:{summary:'Original answer.'}},null);
   const source=store.work.task(taskId)!;
   const db=openDatabase(path);
   try{db.prepare("UPDATE task SET continuation=json_set(continuation,'$.answerDelivery.at','2000-01-01T00:00:00Z') WHERE task_id=?").run(taskId);}finally{db.close();}
   const commandId=randomUUID(),content='Compare the earlier result with this new case.';
   store.accept({version:1,commandId,conversationId:'main',content,...(['target','stale'].includes(mode)?{targetTaskId:taskId}:{})});
   const request=parseModelRequest({id:randomUUID(),model:'fixture',messages:[{role:'user',content}]});store.interpretation.prepare(commandId,request);
   const proposal=[{kind:'start',goal:content,...(mode==='fresh'?{}:{contextFrom:{taskId,revision:mode==='stale'?source.revision-1:source.revision}}),span:{start:0,end:content.length,quote:content}}];
   if(mode==='stale'){
    assert.throws(()=>store.interpretation.commit(commandId,request.id,proposal),/Choose the completed task explicitly/);
    assert.equal(store.work.snapshot().tasks.length,1,'Rejected context selection must not leave an extra task.');
   }else{
    const handling=store.interpretation.commit(commandId,request.id,proposal),task=store.work.task(handling.taskIds[0]!)!;
    if(mode==='target'||mode==='aged')assert.ok(JSON.stringify(store.work.resolveTaskContext(task.id,(task.continuation as {messages:[]}).messages)).includes('Original answer.'));
    else assert.equal(task.continuation,null,'Starting fresh must not acquire similar historical context.');
   }
   assert.equal(store.work.task(taskId)!.status,'completed');
  }finally{store.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
 }
});

test('follow-ups share immutable context and erasure removes their inherited copies',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'Ada inherited context erasure ')),path=join(directory,'ada.sqlite'),store=new ConversationStore(path);
 try{
  const evidence=store.knowledge.capture({id:randomUUID(),causeId:randomUUID(),source:{kind:'source',origin:'owner',text:'Private evidence for this result.'}});
  const taskId=randomUUID();store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:'Inspect private evidence.',model:'fixture'});
  const claim=store.work.claim()!;store.work.advance(claim,'completed',{version:1,stage:'tools',step:randomUUID(),messages:[{role:'user',content:JSON.stringify({recordId:evidence.recordId})}],result:{summary:'The original result.'}},null);
  const original=store.work.task(taskId)!,ids:string[]=[];
  for(const content of ['Explain the result.','Explain its implications.']){
   const commandId=randomUUID();store.accept({version:1,commandId,conversationId:'main',content});const request=parseModelRequest({id:randomUUID(),model:'fixture',messages:[{role:'user',content}]});store.interpretation.prepare(commandId,request);
   const handling=store.interpretation.commit(commandId,request.id,[{kind:'start',goal:content,contextFrom:{taskId,revision:original.revision},span:{start:0,end:content.length,quote:content}}]);ids.push(handling.taskIds[0]!);
  }
  const db=openDatabase(path);
  try{assert.deepEqual(db.prepare("SELECT count(*) n,count(DISTINCT document) snapshots FROM context_reference WHERE kind='task-context'").get(),{n:2,snapshots:1});}finally{db.close();}
  const reopened=new ConversationStore(path);
  try{const child=reopened.work.task(ids[0]!)!;assert.ok(JSON.stringify(reopened.work.resolveTaskContext(child.id,(child.continuation as {messages:[]}).messages)).includes(evidence.recordId));}finally{reopened.close();}
  const plan=store.deletionPlan([evidence.recordId]);assert.ok(ids.every(id=>plan.taskIds.includes(id)));
  store.eraseKnowledge(randomUUID(),[evidence.recordId],plan.fingerprint);
  const check=openDatabase(path);try{assert.deepEqual(check.prepare("SELECT count(*) n FROM context_reference WHERE kind='task-context'").get(),{n:0});}finally{check.close();}
 }finally{store.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
});

test('implicit reuse offers five completions regardless of age, while explicit targets may go further back',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'Ada five follow-up candidates ')),path=join(directory,'ada.sqlite'),store=new ConversationStore(path);
 try{
  const ids:string[]=[];
  for(let index=0;index<7;index++){
   const taskId=randomUUID();ids.push(taskId);
   store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:`Completed investigation ${index}.`,model:'fixture'});
   store.work.advance(store.work.claim()!,'completed',{version:1,stage:'tools',step:randomUUID(),messages:[],result:{summary:`Answer ${index}.`}},null);
  }
  const db=openDatabase(path);
  try{
   for(let index=0;index<ids.length;index++)db.prepare("UPDATE task SET continuation=json_set(continuation,'$.answerDelivery.at',?,'$.answerDelivery.sequence',?) WHERE task_id=?")
    .run(index===6?'2099-01-01T00:00:00Z':'2000-01-01T00:00:00Z',index+1,ids[index]);
   const candidates=conversationTasks(db,null,new Date().toISOString()).filter(task=>task.reusableContext);
   assert.deepEqual(new Set(candidates.map(task=>task.id)),new Set(ids.slice(1,6)),'Exclude the sixth-oldest completion and answers delivered after the input.');
   assert.ok(conversationTasks(db,ids[0]!,new Date().toISOString()).some(task=>task.id===ids[0]&&task.reusableContext),'Explicit selection can reach beyond the five.');
  }finally{db.close();}
  for(const [sourceId,targeted,accepted] of [[ids[1]!,false,true],[ids[0]!,true,true],[ids[0]!,false,false]] as const){
   const commandId=randomUUID(),content='Inspect the evidence behind that answer.';
   store.accept({version:1,commandId,conversationId:'main',content,...(targeted?{targetTaskId:sourceId}:{})});
   const request=parseModelRequest({id:randomUUID(),model:'fixture',messages:[{role:'user',content}]});store.interpretation.prepare(commandId,request);
   const original=store.work.task(sourceId)!;
   const commit=()=>store.interpretation.commit(commandId,request.id,[{kind:'start',goal:content,contextFrom:{taskId:sourceId,revision:original.revision},span:{start:0,end:content.length,quote:content}}]);
   if(accepted){const handling=commit();assert.ok(handling.taskIds.length===1);}
   else{const count=store.work.snapshot().tasks.length;assert.throws(commit,/outside the last five/);assert.equal(store.work.snapshot().tasks.length,count);}
   assert.deepEqual(store.work.task(sourceId),original);
  }
 }finally{store.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
});

test('large inherited context fits a smaller model while retaining source lookup references',()=>{
 const sourceTaskId=randomUUID();
 const inherited={role:'user' as const,content:JSON.stringify({previousTaskContext:{sourceTaskId,sourceRevision:3,goal:'Inspect original evidence.',result:{summary:'Verified total: 42.'},messages:[{role:'tool',content:'Original evidence. '.repeat(80_000)}]},authority:'historical_evidence',priorActionsAlreadyExecuted:true})};
 const request=fitTaskContext({messages:[{role:'system' as const,content:'Current instructions.'},{role:'user' as const,content:'Explain that result.'},inherited],tools:[]},{contextLength:8192,maxOutputTokens:1024},1,1,4096);
 assert.ok(Buffer.byteLength(JSON.stringify(request))<24_000);
 const projected=JSON.parse(request.messages[2]!.content as string);
 assert.equal(projected.contextOmitted,true);assert.equal(projected.retrieval.taskId,sourceTaskId);
 assert.ok(JSON.stringify(projected).includes('Verified total: 42.'));
 assert.ok(inherited.content.length>1_000_000,'Projection must not mutate the retained snapshot.');
});
