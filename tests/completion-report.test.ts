import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import Ajv from 'ajv';
import type {WorkAttempt} from '../packages/protocol/src/work.ts';
import {completionExecutionArguments} from '../apps/server/src/work/completion-report.ts';
import {workTools,LocalTools} from '../apps/server/src/work/tools.ts';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';

function fixture(){
 const taskId=randomUUID(),operationId=randomUUID(),answer='# Finding\n\nAção 日本語 🙂 [Original](https://example.org/).\n\nMaterial access caveat.';
 const observed:WorkAttempt={id:randomUUID(),operationId,taskId,taskRevision:1,generation:randomUUID(),number:1,adapter:'research_web',request:{question:'Public evidence.'},
  outcome:'succeeded',released:true,admittedAt:new Date().toISOString(),sentAt:null,endedAt:new Date().toISOString(),retryAt:null,
  result:{kind:'derived_public_web_research',status:'completed',truncated:false,answer}};
 const args={summary:{researchOperationId:operationId},outcome:'completed',files:[],evidence:[operationId]};
 return{taskId,operationId,answer,observed,args};
}

test('completion schema accepts existing strings and only explicit report references',()=>{
 const validate=new Ajv({strict:false}).compile(workTools.find(tool=>tool.function.name==='finish_task')!.function.parameters),f=fixture();
 assert.equal(validate({...f.args,summary:'An ordinary answer.'}),true);assert.equal(validate(f.args),true);
 for(const summary of [null,[],{}, {researchOperationId:'not-an-operation'}, {researchOperationId:f.operationId,answer:'Injected text'}])assert.equal(validate({...f.args,summary}),false);
});

test('completion resolution preserves exact report text without mutating proposal or observation',()=>{
 const f=fixture(),before=JSON.stringify(f),resolved=completionExecutionArguments(f.taskId,f.args,[f.observed]);
 assert.equal(resolved.summary,f.answer);assert.notEqual(resolved,f.args);assert.equal(JSON.stringify(f),before);
 const text={...f.args,summary:'Existing completion.'};assert.equal(completionExecutionArguments(f.taskId,text,[]),text);
});

test('completion references require current task ownership, the research adapter and settled successful release',()=>{
 const f=fixture();
 for(const change of [{taskId:randomUUID()},{operationId:randomUUID()},{adapter:'run_shell'},{outcome:'failed' as const},{outcome:'pending' as const},{released:false}]){
  assert.throws(()=>completionExecutionArguments(f.taskId,f.args,[{...f.observed,...change}]),/research report/);
 }
 assert.throws(()=>completionExecutionArguments(f.taskId,f.args,[]),/research report/);
 for(const args of [{...f.args,outcome:'blocked'},{...f.args,evidence:[]},{...f.args,summary:{researchOperationId:f.operationId,answer:'Untrusted override'}}])assert.throws(()=>completionExecutionArguments(f.taskId,args,[f.observed]));
});

test('completion references reject partial, missing or malformed report answers',()=>{
 const f=fixture(),report=f.observed.result as Record<string,unknown>;
 for(const result of [null,[],{}, {...report,kind:'source'},{...report,status:'failed'},{...report,truncated:true},{...report,truncated:undefined},{...report,answer:''},{...report,answer:' \n '},{...report,answer:{text:'Untrusted'}}]){
  assert.throws(()=>completionExecutionArguments(f.taskId,f.args,[{...f.observed,result}]),/research report/);
 }
});

test('LocalTools cannot return a successful unresolved object summary outside coordinator resolution',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'Ada completion report ')),tools=new LocalTools(directory),f=fixture();
 try{await assert.rejects(tools.executeOperation(f.taskId,randomUUID(),'finish_task',f.args,f.args,new AbortController().signal,async()=>true),/resolved by the coordinator/);}
 finally{await tools.close();await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
