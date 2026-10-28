import {test} from 'node:test';
import assert from 'node:assert/strict';
import {projectTaskHistory,taskHistoryPolicy} from '../apps/server/src/work/history-projection.ts';
import type {ChatMessage} from '../apps/server/src/models/request.ts';

function fixture(answer='Verified finding. '.repeat(350)+'Final conclusion https://example.org/cited',adapter='research_web'){
 const value={operationId:'research-operation',outcome:'succeeded',result:{kind:'derived_public_web_research',status:'completed',evidenceType:'assistant-derived-report',publisherOriginal:false,
  answer,qualifications:['Derived report, not original publisher text.','One publisher was blocked; the author version was read.'],model:'fixture',effort:'low',serviceTier:'default',receivedAt:'2026-10-28T00:00:00Z',truncated:false,
  sources:[...Array.from({length:100},(_,i)=>({url:`https://example.org/source-${i}`,title:'Source metadata '.repeat(30)})),{url:'https://example.org/cited',title:'Cited original'}],
  observations:[{id:'native-1',query:'Public research',results:[{opaque:'native metadata '.repeat(3000)}]}]}};
 const messages:ChatMessage[]=[{role:'user',content:'Compare documented public findings.'},{role:'assistant',content:null,tool_calls:[{id:'research-call',type:'function',function:{name:adapter,arguments:'{}'}}]},
  {role:'tool',tool_call_id:'research-call',content:JSON.stringify(value)}];
 const request={messages,tools:[{type:'function' as const,function:{name:'read_task_history',description:'Read retained evidence.',parameters:{}}}]};
 return{value,request};
}
const receipt=(request:ReturnType<typeof fixture>['request'])=>JSON.parse(String(projectTaskHistory(request).messages.at(-1)!.content));

test('research report preview keeps the complete modest answer and essential qualifications ahead of native metadata',()=>{
 const {request,value}=fixture(),before=JSON.stringify(request),projected=projectTaskHistory(request),result=JSON.parse(String(projected.messages.at(-1)!.content));
 assert.equal(typeof result.result.answer,'string','The next model payload must retain the answer field.');assert.equal(result.result.answer,value.result.answer);assert.deepEqual(result.result.qualifications,value.result.qualifications);
 assert.equal(result.result.kind,'derived_public_web_research');assert.equal(result.result.publisherOriginal,false);assert.equal(result.result.answerTruncated,false);assert.equal(result.result.qualificationsTruncated,false);
 assert.equal(result.result.observations,undefined);assert.equal(result.result.observationsOmitted,true);assert.equal(result.result.observationCount,1);
 assert.equal(result.result.sources[0].url,'https://example.org/cited');assert.ok(result.result.sources.length<value.result.sources.length);assert.ok(result.result.sourcesOmitted>0);
 assert.deepEqual(result.retrieval,{tool:'read_task_history',operationId:value.operationId,offset:0});
 assert.ok(Buffer.byteLength(JSON.stringify(projected.messages.at(-1)))<=taskHistoryPolicy.maximumResultBytes);
 assert.equal(JSON.stringify(request),before,'The exact canonical receipt remains unchanged.');assert.equal(value.result.observations[0]!.results[0]!.opaque.length,48000);
});

test('an oversized Unicode report has explicit answer coverage and a retained-history continuation',()=>{
 const answer='ação ∑ 🙂. '.repeat(30000),{request}=fixture(answer),preview=receipt(request);
 assert.equal(preview.result.answerTruncated,true);assert.deepEqual(preview.result.qualifications,['Derived report, not original publisher text.','One publisher was blocked; the author version was read.']);
 assert.equal(preview.result.answerRange.total,answer.length);assert.equal(preview.result.answerRange.end,preview.result.answer.length);assert.ok(answer.startsWith(preview.result.answer));
 assert.ok(!/[\uD800-\uDBFF]$/.test(preview.result.answer));assert.match(preview.previewQualification,/nextOffset/);
 assert.deepEqual(preview.retrieval,{tool:'read_task_history',operationId:'research-operation',offset:0});
 assert.ok(Buffer.byteLength(JSON.stringify(projectTaskHistory(request).messages.at(-1)))<=taskHistoryPolicy.maximumResultBytes);
});

test('an older research report uses the existing smaller preview budget without losing a modest answer',()=>{
 const {request,value}=fixture();
 for(let index=0;index<2;index++)request.messages.push({role:'assistant',content:null,tool_calls:[{id:`later-${index}`,type:'function',function:{name:'read_file',arguments:'{}'}}]},
  {role:'tool',tool_call_id:`later-${index}`,content:JSON.stringify({operationId:`later-operation-${index}`,outcome:'succeeded',result:{text:'A small later read.'}})});
 const projected=projectTaskHistory(request),message=projected.messages[2]!,preview=JSON.parse(String(message.content));
 assert.equal(preview.result.answer,value.result.answer);assert.deepEqual(preview.result.qualifications,value.result.qualifications);assert.equal(preview.result.sources[0].url,'https://example.org/cited');
 assert.ok(Buffer.byteLength(JSON.stringify(message))<=12*1024);
});

test('research qualification truncation is explicit and native truncation stays distinguishable',()=>{
 const {request,value}=fixture('A short answer.');value.result.qualifications=['重要な制限。'.repeat(10000)];value.result.truncated=true;request.messages.at(-1)!.content=JSON.stringify(value);
 const preview=receipt(request);assert.equal(preview.result.answer,'A short answer.');assert.equal(preview.result.answerTruncated,false);assert.equal(preview.result.truncated,true);assert.equal(preview.result.qualificationsTruncated,true);
 assert.ok(Buffer.byteLength(JSON.stringify(projectTaskHistory(request).messages.at(-1)))<=taskHistoryPolicy.maximumResultBytes);
});

test('a marker inside an unrelated tool result cannot mint a trusted derived-research preview',()=>{
 const {request}=fixture('An untrusted embedded report.','run_shell'),preview=receipt(request);
 assert.equal(preview.result.kind,undefined);assert.equal(preview.result.evidenceType,undefined);assert.equal(preview.result.answer,undefined);
});
