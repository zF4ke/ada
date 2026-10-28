import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import Database from 'better-sqlite3';
import {ConversationStore} from '../apps/server/src/store.ts';
import type {Task,TaskClaim} from '../packages/protocol/src/work.ts';

async function fixture(){const directory=await mkdtemp(join(tmpdir(),'Ada tree control ')),path=join(directory,'ada.sqlite'),store=new ConversationStore(path),db=new Database(path);const work=store.work;
 const start=(goal:string)=>work.apply({kind:'start',commandId:randomUUID(),taskId:randomUUID(),goal,model:'fixture'})[0]!;
 // Persisted pre-upgrade trees can be deeper than the new creation policy permits.
 const legacyChild=(parent:Task,goal:string)=>{const child=start(goal);db.prepare('UPDATE task SET parent_task_id=? WHERE task_id=?').run(parent.id,child.id);return work.task(child.id)!;};
 const control=(task:Task,kind:'pause'|'resume'|'stop')=>work.apply({kind,commandId:randomUUID(),taskId:task.id,revision:work.task(task.id)!.revision});
 return{directory,store,db,work,start,legacyChild,control,claim:(task:Task)=>work.claim(work.snapshot().tasks.map(x=>x.id).filter(id=>id!==task.id))!,async close(){db.close();store.close();await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}};
}
const admit=(f:Awaited<ReturnType<typeof fixture>>,claim:TaskClaim,adapter='fixture')=>f.work.admit(claim,{id:randomUUID(),effectKey:randomUUID(),adapter,request:adapter==='delegate_task'?{goal:'Independent outcome.'}:{},resources:[]},randomUUID()).attempt;

test('parent pause atomically reaches legacy deep descendants and cleanup does not lose inherited resume provenance',async()=>{
 const f=await fixture();try{
  const root=f.start('Owner outcome'),child=f.legacyChild(root,'Independent part'),grand=f.legacyChild(child,'Legacy nested part'),deep=f.legacyChild(grand,'Legacy deep part'),deeper=f.legacyChild(deep,'Another legacy level'),deepest=f.legacyChild(deeper,'Last legacy level'),other=f.start('Unrelated owner outcome');
  const claim=f.claim(grand),attempt=admit(f,claim);f.work.markSent(claim,attempt.id);
  const paused=f.control(root,'pause');assert.deepEqual(new Set(paused.map(x=>x.id)),new Set([root.id,child.id,grand.id,deep.id,deeper.id,deepest.id]));
  for(const task of [root,child,grand,deep,deeper,deepest])assert.equal(f.work.task(task.id)!.intent,'pause');assert.equal(f.work.task(other.id)!.intent,'run');
  assert.throws(()=>admit(f,claim),/claim/);assert.throws(()=>f.control(deep,'resume'),/ancestor/);
  f.work.observe({id:randomUUID(),attemptId:attempt.id,outcome:'cancelled',released:true,result:{cancelled:true}});
  assert.equal(f.work.task(grand.id)!.status,'waiting');
  f.control(root,'resume');for(const task of [root,child,grand,deep,deeper,deepest])assert.equal(f.work.task(task.id)!.intent,'run');
  assert.equal(f.work.attempt(attempt.id)!.outcome,'cancelled');assert.equal(f.work.attempts(grand.id).length,1);
 }finally{await f.close();}
});

test('tree pause and its command receipt roll back together if a descendant transition cannot commit',async()=>{
 const f=await fixture();try{
  const root=f.start('Owner outcome'),child=f.legacyChild(root,'Part'),grand=f.legacyChild(child,'Nested part');
  f.db.exec(`CREATE TRIGGER fail_tree_pause BEFORE INSERT ON task_transition WHEN NEW.kind='task.pause' AND NEW.task_id='${grand.id}' BEGIN SELECT RAISE(ABORT,'fixture descendant transition failure'); END`);
  const request={kind:'pause' as const,commandId:randomUUID(),taskId:root.id,revision:f.work.task(root.id)!.revision};assert.throws(()=>f.work.apply(request),/fixture/);
  for(const task of [root,child,grand])assert.equal(f.work.task(task.id)!.intent,'run');
  assert.equal(f.db.prepare('SELECT 1 FROM task_command WHERE command_id=?').get(request.commandId),undefined);
  f.db.exec('DROP TRIGGER fail_tree_pause');assert.equal(f.work.apply(request).length,3);assert.equal(f.work.apply(request).length,3);
 }finally{await f.close();}
});

test('legacy running descendants cannot claim admit or resume through an already paused ancestor',async()=>{
 const f=await fixture();try{
  const root=f.start('Owner outcome'),child=f.legacyChild(root,'Running legacy child'),grand=f.legacyChild(child,'Queued legacy descendant'),claim=f.claim(child);
  // Simulate a persisted pause written by the former root-only implementation.
  f.db.prepare("UPDATE task SET intent='pause',status='waiting' WHERE task_id=?").run(root.id);
  assert.throws(()=>admit(f,claim),/ancestor/);assert.equal(f.claim(grand),undefined);assert.throws(()=>f.control(child,'resume'),/ancestor/);
  assert.equal(f.work.task(child.id)!.intent,'run','The authority guard does not invent new owner controls.');
 }finally{await f.close();}
});

test('root resume preserves explicit child pause and later child resume restores only inherited descendants',async()=>{
 const f=await fixture();try{
  const root=f.start('Owner outcome'),child=f.legacyChild(root,'A branch'),grand=f.legacyChild(child,'Legacy nested branch'),deep=f.legacyChild(grand,'Legacy deep branch');
  const held=f.legacyChild(root,'Already paused'),stopped=f.legacyChild(root,'Stopped branch'),done=f.legacyChild(root,'Finished branch');
  f.control(held,'pause');f.control(stopped,'stop');const doneClaim=f.claim(done);f.work.advance(doneClaim,'completed',{result:{summary:'Preserved result.'}},null);
  f.control(root,'pause');f.control(child,'pause');f.control(root,'resume');
  assert.equal(f.work.task(root.id)!.intent,'run');for(const task of [child,grand,deep,held])assert.equal(f.work.task(task.id)!.intent,'pause');
  assert.equal(f.work.task(stopped.id)!.intent,'stop');assert.equal(f.work.task(done.id)!.status,'completed');
  f.control(child,'resume');for(const task of [child,grand,deep])assert.equal(f.work.task(task.id)!.intent,'run');assert.equal(f.work.task(held.id)!.intent,'pause');
  assert.deepEqual(f.work.task(done.id)!.continuation,{result:{summary:'Preserved result.'},answerDelivery:(f.work.task(done.id)!.continuation as {answerDelivery:unknown}).answerDelivery});
 }finally{await f.close();}
});

test('root stop reaches deep work and root resume never revives stopped or completed descendants',async()=>{
 const f=await fixture();try{
  const root=f.start('Owner outcome'),child=f.legacyChild(root,'Part'),grand=f.legacyChild(child,'Nested part'),done=f.legacyChild(root,'Complete part');
  const doneClaim=f.claim(done);f.work.advance(doneClaim,'completed',{result:{summary:'Already verified.'}},null);const before=f.work.task(done.id)!;
  const claim=f.claim(grand);f.control(root,'stop');assert.throws(()=>admit(f,claim),/claim/);
  for(const task of [root,child,grand])assert.equal(f.work.task(task.id)!.intent,'stop');assert.deepEqual(f.work.task(done.id),before);
  f.control(root,'resume');assert.equal(f.work.task(root.id)!.intent,'run');assert.equal(f.work.task(child.id)!.intent,'stop');assert.equal(f.work.task(grand.id)!.intent,'stop');
 }finally{await f.close();}
});

test('parent Stop preserves failed child results but forbids model reuse after only the parent resumes',async()=>{
 const f=await fixture();try{
  const root=f.start('Owner outcome'),child=f.legacyChild(root,'Independent failed scope'),done=f.legacyChild(root,'Completed scope');
  const childClaim=f.claim(child);f.work.advance(childClaim,'failed',{result:{summary:'The recorded failure remains visible.'}},null);
  const doneClaim=f.claim(done);f.work.advance(doneClaim,'completed',{result:{summary:'Verified completed result.'}},null);
  const failed=f.work.task(child.id)!,completed=f.work.task(done.id)!;
  f.control(root,'stop');f.control(root,'resume');
  const rootClaim=f.claim(root),reuse=f.work.admit(rootClaim,{id:randomUUID(),effectKey:randomUUID(),adapter:'steer_child_task',request:{taskId:child.id,revision:f.work.task(child.id)!.revision,goal:'Retry this required scope.'},resources:[]},randomUUID()).attempt;
  assert.throws(()=>f.work.coordinate(rootClaim,reuse.id),/Resume|stopped/);
  assert.equal(f.work.task(child.id)!.intent,'stop');assert.equal(f.work.task(child.id)!.status,'failed');
  assert.deepEqual(f.work.task(child.id)!.continuation,failed.continuation);assert.deepEqual(f.work.task(done.id),completed);
  f.control(child,'resume');assert.equal(f.work.task(child.id)!.intent,'run');assert.equal(f.work.task(child.id)!.status,'ready');
 }finally{await f.close();}
});

test('root owns a bounded direct fanout and neither direct start nor recursive admission bypasses it',async()=>{
 const f=await fixture();try{
  const root=f.start('Owner outcome'),claim=f.claim(root),children:Task[]=[];
  for(let i=0;i<3;i++){const attempt=admit(f,claim,'delegate_task');const observed=f.work.coordinate(claim,attempt.id);children.push(f.work.task((observed.result as {taskId:string}).taskId)!);}
  assert.equal(f.work.delegationAvailability(root.id).occupiedSlots,3);assert.equal(f.work.delegationAvailability(root.id).allowed,false);
  assert.throws(()=>admit(f,claim,'delegate_task'),/budget/);
  assert.throws(()=>f.work.apply({kind:'start',commandId:randomUUID(),taskId:randomUUID(),goal:'Fourth',model:'fixture',parent:{id:root.id,revision:f.work.task(root.id)!.revision}}),/budget/);
  const child=children[0]!,childClaim=f.claim(child);assert.throws(()=>admit(f,childClaim,'delegate_task'),/root/);
  assert.throws(()=>f.work.apply({kind:'start',commandId:randomUUID(),taskId:randomUUID(),goal:'Recursive copy',model:'fixture',parent:{id:child.id,revision:f.work.task(child.id)!.revision}}),/root/);
  const held=admit(f,childClaim);f.work.markSent(childClaim,held.id);f.db.prepare("UPDATE task SET status='completed',worker_generation=NULL WHERE task_id=?").run(child.id);
  assert.equal(f.work.delegationAvailability(root.id).allowed,false,'Unreleased terminal work still owns a slot.');
  f.work.observe({id:randomUUID(),attemptId:held.id,outcome:'cancelled',released:true,result:{released:true}});assert.equal(f.work.delegationAvailability(root.id).allowed,true);
  const next=admit(f,claim,'delegate_task');f.work.coordinate(claim,next.id);assert.equal(f.work.children(root.id).length,4);assert.equal(f.work.delegationAvailability(root.id).occupiedSlots,3);
 }finally{await f.close();}
});

test('failed scopes retain delegation slots but fully released terminal scopes allow root-owned completion',async()=>{
 const f=await fixture();try{
  const root=f.start('Owner outcome'),rootClaim=f.claim(root),children:Task[]=[];
  for(let index=0;index<3;index++){const attempt=admit(f,rootClaim,'delegate_task'),result=f.work.coordinate(rootClaim,attempt.id);children.push(f.work.task((result.result as {taskId:string}).taskId)!);}
  for(const child of children){const claim=f.claim(child);f.work.advance(claim,'failed',{result:{summary:'Recorded failure remains visible.'}},null);}
  assert.equal(f.work.delegationAvailability(root.id).occupiedSlots,3);assert.throws(()=>admit(f,rootClaim,'delegate_task'),/budget/);
  assert.deepEqual(f.work.childCompletionState(root.id),{blocked:false,requiresOwnedVerification:true});assert.equal(f.work.waitForChildren(rootClaim,null),false);
  const reuse=f.work.admit(rootClaim,{id:randomUUID(),effectKey:randomUUID(),adapter:'steer_child_task',request:{taskId:children[0]!.id,revision:f.work.task(children[0]!.id)!.revision,goal:'Reuse the same independent scope.'},resources:[]},randomUUID()).attempt;
  f.work.coordinate(rootClaim,reuse.id);assert.equal(f.work.task(children[0]!.id)!.status,'ready');assert.equal(f.work.childCompletionState(root.id).blocked,true);
  f.control(children[0]!,'stop');assert.equal(f.work.childCompletionState(root.id).blocked,false);assert.equal(f.work.children(root.id).filter(x=>x.status==='failed').length,2);
 }finally{await f.close();}
});

test('active paused and terminal-unreleased children still block parent completion',async()=>{
 const f=await fixture();try{
  const root=f.start('Owner outcome'),child=f.legacyChild(root,'Independent work'),rootClaim=f.claim(root);
  assert.equal(f.work.childCompletionState(root.id).blocked,true);assert.throws(()=>f.work.advance(rootClaim,'completed',null,null),/child work/);
  f.control(child,'pause');assert.equal(f.work.childCompletionState(root.id).blocked,true);
  f.control(child,'resume');const claim=f.claim(child),attempt=admit(f,claim);f.work.markSent(claim,attempt.id);f.db.prepare("UPDATE task SET status='failed',worker_generation=NULL WHERE task_id=?").run(child.id);
  assert.equal(f.work.childCompletionState(root.id).blocked,true);assert.throws(()=>f.work.advance(rootClaim,'completed',null,null),/child work/);
  f.work.observe({id:randomUUID(),attemptId:attempt.id,outcome:'cancelled',released:true,result:{released:true}});assert.equal(f.work.childCompletionState(root.id).blocked,false);
 }finally{await f.close();}
});
