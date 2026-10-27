import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fitTaskContext} from '../apps/server/src/work/context-projection.ts';
import {projectTaskHistory} from '../apps/server/src/work/history-projection.ts';
import {conversationInputBytes,conversationInputTokens} from '../apps/server/src/models/context-budget.ts';
import {modelContextBytes,estimatedModelInputTokens} from '../apps/server/src/models/input-size.ts';
import type {ChatMessage} from '../apps/server/src/models/request.ts';

function fixture(unicode=false,instructions=1000){
 const sources=Array.from({length:8},(_,i)=>{
  const text=(unicode?'Original evidence Ω 🧠. ':'Original evidence. ').repeat(1100).slice(0,16000);
  return {url:`https://publisher.org/${i}`,status:200,ok:true,text,hash:String(i).repeat(64),untrusted:true,
   range:{start:0,end:text.length,total:text.length,next:null},retained:{source:{recordId:`source-${i}`,revisionId:`revision-${i}`},original:{recordId:`asset-${i}`,revisionId:`raw-${i}`}}};
 });
 const messages:ChatMessage[]=[{role:'system',content:'Required instructions. '+'x'.repeat(instructions)},{role:'user',content:'Compare the independent original sources.'},
  {role:'assistant',content:null,tool_calls:[{id:'sources',type:'function',function:{name:'read_web_sources',arguments:'{}'}}]},
  {role:'tool',tool_call_id:'sources',content:JSON.stringify({operationId:'source-operation',outcome:'succeeded',result:{sources,partial:false}})}];
 return {messages,tools:[{type:'function' as const,function:{name:'read_task_history',description:'Read exact retained evidence.',parameters:{}}}]};
}
const receipt=(request:{messages:ChatMessage[]})=>JSON.parse(String(request.messages.find(message=>message.tool_call_id==='sources')!.content));
function verify(input:ReturnType<typeof fixture>,projected:ReturnType<typeof fixture>){
 const originals=receipt(input).result.sources,result=receipt(projected);
 assert.equal(result.operationId,'source-operation');assert.equal(result.result.sources.length,8);
 for(const source of result.result.sources){
  const original=originals.find((item:{url:string})=>item.url===source.url);
  assert.ok(original);assert.equal(source.hash,original.hash);assert.deepEqual(source.retained,original.retained);
  assert.equal(source.text,original.text.slice(source.range.start,source.range.end));
  assert.doesNotMatch(source.text,/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u);
 }
 return result.result.sources.reduce((total:number,source:{text:string})=>total+source.text.length,0);
}

test('known large context retains useful source text beyond the unknown-capacity preview without changing evidence',()=>{
 for(const unicode of [false,true]){
  const input=fixture(unicode),canonical=JSON.stringify(input),baseline=projectTaskHistory(input);
  const projected=fitTaskContext(input,{contextLength:1048576},1,undefined,65536);
  const before=verify(input,baseline),after=verify(input,projected);
  assert.ok(after>before+20000);assert.ok(Buffer.byteLength(JSON.stringify(receipt(projected)))<=65536);
  assert.ok(modelContextBytes(projected)<=conversationInputBytes(1048576,2048));
  assert.equal(JSON.stringify(input),canonical);assert.deepEqual(fitTaskContext(projected,{contextLength:1048576},1,undefined,65536),projected);
 }
});

test('unknown and smaller contexts keep the existing source budget',()=>{
 for(const limits of [undefined,{contextLength:32768},{contextLength:131072}]){
  const input=fixture(),baseline=projectTaskHistory(input),projected=fitTaskContext(input,limits,1,undefined,65536);
  assert.deepEqual(receipt(projected),receipt(baseline));verify(input,projected);
 }
});

test('packed mandatory input falls back to the original preview instead of failing a fitting request',()=>{
 const capacity=262144,budget=conversationInputBytes(capacity,2048),input=fixture(false,budget-45000),canonical=JSON.stringify(input);
 const projected=fitTaskContext(input,{contextLength:capacity},1,undefined,65536);
 verify(input,projected);assert.ok(modelContextBytes(projected)<=budget);
 assert.ok(Buffer.byteLength(JSON.stringify(receipt(projected)))<=32768);
 assert.equal(projected.messages[0]!.content,input.messages[0]!.content);assert.equal(JSON.stringify(input),canonical);
});

test('output reserves and calibrated input size remain authoritative for larger source previews',()=>{
 for(const ratio of [undefined,.25,.8,1.2]){
  const input=fixture(true),limits={contextLength:262144,outputReserveTokens:216000};
  const projected=fitTaskContext(input,limits,1,ratio,65536);
  verify(input,projected);assert.ok(estimatedModelInputTokens(projected,ratio)<=conversationInputTokens(limits.contextLength,limits.outputReserveTokens));
  assert.ok(Buffer.byteLength(JSON.stringify(receipt(projected)))<=32768);
 }
});

test('older source groups still shrink after larger fresh receipts and keep exact identities',()=>{
 const input=fixture(),aged={...input,messages:[...input.messages]};
 for(let i=0;i<3;i++)aged.messages.push({role:'assistant',content:null,tool_calls:[{id:`later-${i}`,type:'function',function:{name:'read_file',arguments:'{}'}}]},
  {role:'tool',tool_call_id:`later-${i}`,content:JSON.stringify({operationId:`later-${i}`,outcome:'succeeded',result:{text:'Later observed input.'}})});
 const projected=fitTaskContext(aged,{contextLength:1048576},1,undefined,65536);verify(input,projected);
 assert.ok(Buffer.byteLength(JSON.stringify(receipt(projected)))<=12*1024);
});
