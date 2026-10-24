import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {ConversationStore} from '../apps/server/src/store.ts';
import {openDatabase} from '../apps/server/src/security/database.ts';
import type {KnowledgeRevision} from '../packages/protocol/src/knowledge.ts';

test('memory usage counts distinct tasks across revisions, separates reviews, and omits erased tasks',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'Ada memory usage ')),path=join(directory,'ada.sqlite'),store=new ConversationStore(path);
 try{
  const external={namespace:'fixture/usage',id:randomUUID()};
  let source=store.knowledge.capture({id:randomUUID(),causeId:randomUUID(),source:{kind:'source',origin:'owner',text:'Retained original evidence.',external}});
  const select=(taskId:string,record:KnowledgeRevision)=>{
   const offer=store.context.offer(taskId,store.work.task(taskId)!.revision,{text:'Retained original evidence',directIds:[record.recordId]});
   const candidates=[...offer.candidates.guidance,...offer.candidates.candidates];
   store.context.accept(taskId,{offerId:offer.id,selections:candidates.map(item=>({recordId:item.record.recordId,revisionId:item.record.revisionId,purpose:'Recover the original evidence for this request.'})),exclusions:[],reviews:offer.changes.map(item=>({sequence:item.sequence,disposition:'applicable',reason:'Fixture evidence inspected.'})),gaps:[]});
  };
  const tasks:string[]=[];
  for(let index=0;index<7;index++){
   const taskId=randomUUID();tasks.push(taskId);store.work.apply({kind:'start',commandId:randomUUID(),taskId,goal:`Read evidence ${index}.`,model:'fixture'});
   if(index===6){const db=openDatabase(path);try{db.prepare("UPDATE task SET purpose='memory-review' WHERE task_id=?").run(taskId);}finally{db.close();}}
   select(taskId,source);select(taskId,source);
  }
  source=store.knowledge.capture({id:randomUUID(),causeId:randomUUID(),baseRevisionId:source.revisionId,source:{kind:'source',origin:'owner',text:'Retained original evidence, with an added qualification.',external}});
  select(tasks[0]!,source);
  const usage=store.knowledge.recordProcessing(source.recordId)!.usage!;
  assert.equal(usage.ownerTasks,6);assert.equal(usage.reviewTasks,1);assert.equal(usage.recent.length,5);
  assert.equal(new Set(usage.recent.map(item=>item.taskId)).size,5);
  assert.equal(usage.recent.find(item=>item.taskId===tasks[0])?.revisionId,source.revisionId);
  assert.ok(usage.recent.every(item=>item.purpose.includes('Recover the original evidence')));
  const db=openDatabase(path);try{db.prepare('INSERT INTO erased_task VALUES(?)').run(tasks[0]);}finally{db.close();}
  const after=store.knowledge.recordProcessing(source.recordId)!.usage!;
  assert.equal(after.ownerTasks,5);assert.ok(after.recent.every(item=>item.taskId!==tasks[0]));
  const plan=store.deletionPlan([source.recordId]);store.eraseKnowledge(randomUUID(),[source.recordId],plan.fingerprint);
  assert.equal(store.knowledge.recordProcessing(source.recordId),undefined);
 }finally{store.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
});

test('review activity reports empty kinds explicitly without treating selections as outcomes',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'Ada memory activity ')),store=new ConversationStore(join(directory,'ada.sqlite'));
 try{
  const activity=store.reviews.state().activity!;
  assert.deepEqual(activity,{completedReviews:0,failedReviews:0,insights:0,kinds:[{kind:'relationship',records:0,ownerTasks:0,reviewTasks:0},{kind:'group',records:0,ownerTasks:0,reviewTasks:0}]});
  assert.equal(store.reviews.state(1).activity,undefined,'Older pages do not repeat the aggregate query.');
 }finally{store.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
});

test('review activity separates stored relationships and groups from owner and review selections',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'Ada memory activity ')),path=join(directory,'ada.sqlite'),store=new ConversationStore(path);
 try{
  const sources=['Original project requirement.','Original course milestone.'].map(text=>store.knowledge.capture({id:randomUUID(),causeId:randomUUID(),source:{kind:'source',origin:'owner',text}}));
  const [relationship,group]=store.knowledge.commit({id:randomUUID(),causeId:randomUUID(),changes:[{
   recordId:randomUUID(),revisionId:randomUUID(),baseRevisionId:null,content:{kind:'relationship',relation:'Milestone dependency',description:'The project depends on the milestone.',state:'proposed',scope:{mode:'unknown',basis:'inferred',description:'This project.',entities:[]}},
   links:[{role:'derived_from',recordId:sources[0]!.recordId,revisionId:sources[0]!.revisionId},...sources.map(source=>({role:'participant' as const,recordId:source.recordId,revisionId:source.revisionId}))],
  },{
   recordId:randomUUID(),revisionId:randomUUID(),baseRevisionId:null,content:{kind:'group',name:'Project planning',purpose:'Retrieve the project constraints together.',abilityEvidence:'unassessed'},
   links:[{role:'derived_from',recordId:sources[0]!.recordId,revisionId:sources[0]!.revisionId},...sources.map(source=>({role:'member' as const,recordId:source.recordId,revisionId:source.revisionId}))],
  }]});
  const review=store.reviews.schedule('fixture')!,ownerId=randomUUID();assert.ok(review);
  store.work.apply({kind:'start',commandId:randomUUID(),taskId:ownerId,goal:'Check the project constraints.',model:'fixture'});
  for(const taskId of [review.id,ownerId,ownerId]){
   const offer=store.context.offer(taskId,store.work.task(taskId)!.revision,{text:'Project constraints',directIds:[relationship!.recordId,group!.recordId]});
   store.context.accept(taskId,{offerId:offer.id,selections:[...offer.candidates.guidance,...offer.candidates.candidates].map(item=>({recordId:item.record.recordId,revisionId:item.record.revisionId,purpose:'Inspect the project constraints.'})),exclusions:[],reviews:offer.changes.map(item=>({sequence:item.sequence,disposition:'applicable',reason:'Read the evidence.'})),gaps:[]});
  }
  const db=openDatabase(path);try{db.prepare("UPDATE task SET status='completed' WHERE task_id=?").run(review.id);}finally{db.close();}
  const activity=store.reviews.state().activity!;
  assert.equal(activity.completedReviews,1);
  assert.deepEqual(activity.kinds,[{kind:'relationship',records:1,ownerTasks:1,reviewTasks:1},{kind:'group',records:1,ownerTasks:1,reviewTasks:1}]);
 }finally{store.close();await rm(directory,{recursive:true,force:true,maxRetries:10});}
});
