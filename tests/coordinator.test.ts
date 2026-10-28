import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, access, mkdir, writeFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import Ajv from 'ajv';
import type { ModelAttempt, ModelState } from '../packages/protocol/src/models.ts';
import type { TaskCommand } from '../packages/protocol/src/work.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import type { ChatMessage, ToolSchema } from '../apps/server/src/models/request.ts';
import type { KnowledgeOffer } from '../packages/protocol/src/activation.ts';
import { BrowserTools } from '../apps/server/src/work/browser.ts';
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import type { ModelService } from '../apps/server/src/models/service.ts';
import type { ResearchWebResult } from '../apps/server/src/codex/public-web.ts';
import { CodexPublicWebReleaseError } from '../apps/server/src/codex/public-web.ts';

type Invocation = { id: string; model: string; messages: ChatMessage[]; tools?: ToolSchema[]; toolChoice?: 'required' };

test('resuming a provider failure changes model without reusing its admitted Zen request', async () => {
  const calls: string[] = [];
  const f = await fixture(async request => {
    calls.push(request.model);
    if (request.model === 'zen-unavailable') return { ...response(request, []), status: 'failed', error: 'Zen’s current free offer could not be verified.', failure: { code: 'metadata_unavailable', retryable: false } };
    return waitingResponse(request);
  });
  try {
    const command = { ...start('Merge the update'), model: 'zen-unavailable' }; await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    const task = (await f.persistence.work('task', command.taskId))!;
    assert.match(task.waitReason!, /Zen/);
    await f.work.command({ kind: 'resume', taskId: task.id, revision: task.revision, commandId: randomUUID(), model: 'codex/gpt-6.1-sol' });
    await until(async () => calls.length === 2 && (await f.persistence.work('task', task.id))?.status === 'waiting');
    assert.deepEqual(calls, ['zen-unavailable', 'codex/gpt-6.1-sol']);
    const attempts = (await f.persistence.work('attempts', task.id)).filter(attempt => attempt.adapter === 'model');
    assert.equal(attempts.length, 2); assert.notEqual(attempts[0]!.operationId, attempts[1]!.operationId);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});
type Proposal = NonNullable<ModelAttempt['tools']>[number];
function response(request: Invocation, tools: Proposal[]): ModelAttempt {
  return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
    usage: { inputTokens: 10, outputTokens: 10, cost: 0, accounting: 'observed' }, tools,
    continuation: { role: 'assistant', content: null, tool_calls: tools.map(tool => ({ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } })) } };
}
function waitingResponse(request: Invocation): ModelAttempt {
  return { ...response(request, []), status: 'refused', text: 'Needs owner input.', continuation: { role: 'assistant', content: 'Needs owner input.' } };
}
const proposal = (name: string, args: Record<string, unknown>): Proposal => ({ id: randomUUID(), name,
  arguments: name === 'finish_task' ? { outcome: 'completed', ...args } : args });
async function fixture(respond: (request: Invocation, signal?: AbortSignal) => Promise<ModelAttempt>, retryDelay: (attempt: number) => number = () => 5, contextWindow?: number, browsers?: BrowserTools, contextLimits?: { contextLength?: number; maxOutputTokens?: number }, research?: Pick<ModelService, 'researchWebAvailable'|'prepareResearchWeb'|'researchWeb'>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada coordinator '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const attempts = new Map<string, ModelAttempt>(), faults: unknown[] = [];
  const models = { async invoke(raw: unknown, signal?: AbortSignal) { const request = raw as Invocation; const result = await respond(request, signal); attempts.set(request.id, result); return result; },
    async attempt(id: string) { return attempts.get(id); }, cancel() {}, async contextWindow() { return contextWindow; },
    ...(contextLimits ? { async contextLimits() { return contextLimits; } } : {}), ...research };
  const tools = new LocalTools(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe')), browsers);
  const work = new WorkCoordinator(persistence, models, tools, 4, retryDelay);
  work.on('fault', error => faults.push(error)); await work.initialize();
  return { directory, persistence, work, tools, faults, async close() {
    await work.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada coordinator '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}
const start = (goal: string): TaskCommand => ({ commandId: randomUUID(), kind: 'start', taskId: randomUUID(), goal, model: 'fixture' });

for(const control of ['pause','stop'] as const)test(`parent ${control} cancels every legacy descendant model and no late delegation dispatches`,async()=>{
 let release!:()=>void;const gate=new Promise<void>(resolve=>release=resolve),signals=new Map<string,AbortSignal>();
 const f=await fixture(async(request,signal)=>{
  const selection=selectResearchOffer(request);if(selection)return selection;
  const goal=String(request.messages[1]!.content);signals.set(goal,signal!);await gate;
  return goal==='Unrelated work'?waitingResponse(request):response(request,[proposal('delegate_task',{goal:'A late duplicate scope.'})]);
 });
 try{
  const root=start('Owner tree'),child=start('Legacy child'),grand=start('Legacy grandchild'),other=start('Unrelated work');
  for(const command of [root,child,grand,other])await f.persistence.work('apply',command);
  const db=new Database(join(f.directory,'ada.sqlite'));try{db.prepare('UPDATE task SET parent_task_id=? WHERE task_id=?').run(root.taskId,child.taskId);db.prepare('UPDATE task SET parent_task_id=? WHERE task_id=?').run(child.taskId,grand.taskId);}finally{db.close();}
  await f.work.refresh();await until(async()=>signals.size===4);
  const current=(await f.persistence.work('task',root.taskId))!;await f.work.command({kind:control,commandId:randomUUID(),taskId:root.taskId,revision:current.revision});
  for(const goal of ['Owner tree','Legacy child','Legacy grandchild'])assert.equal(signals.get(goal)!.aborted,true);assert.equal(signals.get('Unrelated work')!.aborted,false);
  release();await until(async()=>{const tasks=await f.persistence.work('snapshot');return tasks.tasks.filter(x=>x.id!==other.taskId).every(x=>x.intent===control&&x.generation===null);});
  await new Promise(resolve=>setTimeout(resolve,30));assert.equal((await f.persistence.work('snapshot')).tasks.length,4);
  for(const command of [root,child,grand])assert.equal((await f.persistence.work('attempts',command.taskId)).filter(x=>x.adapter==='delegate_task').length,0);
  assert.deepEqual(f.faults,[]);
 }finally{release();await f.close();}
});

test('refresh aborts a held descendant read after ancestor failure and resume restores eligible work',async()=>{
 let releaseRead!:()=>void,readSignal:AbortSignal|undefined,reads=0,childTurns=0;
 const readGate=new Promise<void>(resolve=>releaseRead=resolve);
 const binding={model:'codex/gpt-6.1-sol',effort:'low' as const,serviceTier:'default' as const,fingerprint:'a'.repeat(64)};
 const f=await fixture(async request=>{
  const selection=selectResearchOffer(request);if(selection)return selection;
  if(request.messages[1]!.content==='Root with a held read')return waitingResponse(request);
  if(childTurns++===0)return response(request,[proposal('research_web',{question:'Read bounded public evidence.'})]);
  return response(request,[proposal('finish_task',{summary:'Continued after root resume.',files:[],evidence:[]})]);
 },undefined,undefined,undefined,undefined,{researchWebAvailable:()=>true,prepareResearchWeb:async()=>binding,researchWeb:async(_id,_binding,_request,signal,authorize)=>{await authorize();reads++;readSignal=signal;await readGate;return derivedReport();}});
 try{
  const root={...start('Root with a held read'),model:binding.model};await f.persistence.work('apply',root);
  const parentClaim=(await f.persistence.work('claim'))!;assert.equal(parentClaim.taskId,root.taskId);
  await f.persistence.work('advance',parentClaim,'waiting',null,'The root waits while its independent child reads.');
  const parent=(await f.persistence.work('task',root.taskId))!;
  const child={...start('Child held public read'),model:binding.model,parent:{id:parent.id,revision:parent.revision}};await f.persistence.work('apply',child);
  await f.work.refresh();await until(async()=>Boolean(readSignal));
  await f.work.refresh();assert.equal(readSignal!.aborted,false,'A waiting parent permits independent child work.');
  const waitingParent=(await f.persistence.work('task',root.taskId))!;assert.equal(await f.persistence.work('wake',root.taskId,waitingParent.revision),true);const failingClaim=(await f.persistence.work('claim'))!;assert.equal(failingClaim.taskId,root.taskId);
  await f.persistence.work('advance',failingClaim,'failed',{result:{summary:'The root could not continue.'}},'The root could not continue.');
  await f.work.refresh();assert.equal(readSignal!.aborted,true,'Ancestor failure must abort the in-flight read without a new owner control.');
  releaseRead();await until(async()=>!(await f.persistence.work('task',child.taskId))?.generation);
  const held=(await f.persistence.work('task',child.taskId))!;assert.equal(held.intent,'run');assert.equal(held.status,'ready');assert.equal(await f.persistence.work('claim'),undefined);
  const attempt=(await f.persistence.work('attempts',child.taskId)).find(item=>item.adapter==='research_web')!;
  assert.notEqual(attempt.outcome,'succeeded');assert.ok(!JSON.stringify(attempt.result).includes('Synthetic derived finding.'));
  const failed=(await f.persistence.work('task',root.taskId))!;await f.work.command({kind:'resume',commandId:randomUUID(),taskId:failed.id,revision:failed.revision});
  await until(async()=>(await f.persistence.work('task',child.taskId))?.status==='completed');assert.equal(reads,1);assert.deepEqual(f.faults,[]);
 }finally{releaseRead();await f.close();}
});

test('child tool visibility and rediscovery cannot expose recursive delegation',async()=>{
 let childTurn=0,rootTurn=0,childId='';
 const f=await fixture(async request=>{
  const selection=selectResearchOffer(request);if(selection)return selection;
  if(request.messages[1]!.content==='Root outcome'){
   if(rootTurn++===0)return response(request,[proposal('delegate_task',{goal:'Independent worker outcome'})]);
   const outputs=request.messages.filter(x=>x.role==='tool').map(x=>JSON.parse(String(x.content)));const delegated=outputs.find(x=>x.result?.taskId);if(delegated)childId=delegated.result.taskId;
   if(outputs.some(x=>x.result?.children?.every((child:{status:string})=>child.status==='completed')))return response(request,[proposal('finish_task',{summary:'Integrated the child result.',files:[],evidence:[]})]);
   return response(request,[proposal('await_child_tasks',{})]);
  }
  const budget=JSON.parse(String(request.messages.at(-1)!.content)).delegationBudget;assert.equal(budget.role,'worker');assert.equal(budget.allowed,false);
  assert.ok(!request.tools!.some(x=>x.function.name==='delegate_task'));assert.ok(!request.tools!.find(x=>x.function.name==='discover_tools')?.function.description.includes('delegate_task'));
  if(childTurn++===0)return response(request,[proposal('discover_tools',{families:['delegation']})]);
  const discovered=lastTool(request)!;assert.ok(!(discovered.result.loaded as string[]).includes('delegate_task'));
  return response(request,[proposal('finish_task',{summary:'Finished inline.',files:[],evidence:[]})]);
 });
 try{
  const command=start('Root outcome');await f.work.command(command);await until(async()=>Boolean(childId&&(await f.persistence.work('task',childId))?.status==='completed'));
  assert.equal((await f.persistence.work('snapshot')).tasks.length,2);assert.equal((await f.persistence.work('attempts',childId)).filter(x=>x.adapter==='delegate_task').length,0);
  const root=(await f.persistence.work('task',command.taskId))!;await f.work.command({kind:'pause',commandId:randomUUID(),taskId:root.id,revision:root.revision});assert.deepEqual(f.faults,[]);
 }finally{await f.close();}
});

test('root handles a failed child inline and finishes only after its own verification without replacing the child',async()=>{
 let rejectedUnverified=false,childId='',rootTurn=0;
 const f=await fixture(async request=>{
  const selection=selectResearchOffer(request);if(selection)return selection;
  if(request.messages[1]!.content!=='Owner outcome')return response(request,[proposal('finish_task',{outcome:'blocked',summary:'Could not verify the independent part.',files:[],evidence:[]})]);
  const outputs=request.messages.filter(x=>x.role==='tool').map(x=>JSON.parse(String(x.content)));
  if(rootTurn++===0)return response(request,[proposal('delegate_task',{goal:'Independent part'})]);
  const delegated=outputs.find(x=>x.result?.taskId);if(delegated)childId=delegated.result.taskId;
  const children=outputs.find(x=>x.result?.children)?.result.children;
  if(!children)return response(request,[proposal('await_child_tasks',{})]);
  assert.equal(children[0].status,'failed');assert.equal(children[0].result.summary,'Could not verify the independent part.');
  const latest=lastTool(request)!;
  if(!outputs.some(x=>x.result?.code==='invalid_completion_evidence'))return response(request,[proposal('finish_task',{summary:'Premature success without a check.',files:[],evidence:[]})]);
  rejectedUnverified=true;
  if(latest.result.code==='invalid_completion_evidence')return response(request,[proposal('write_file',{path:'verified.txt',text:'Completed the required scope inline.',expectedHash:null})]);
  if(latest.result.text===undefined)return response(request,[proposal('read_file',{path:'verified.txt'})]);
  return response(request,[proposal('finish_task',{summary:'Covered the failed scope inline and verified the complete outcome.',files:[{path:'verified.txt',hash:latest.result.hash,bytes:latest.result.bytes}],evidence:[latest.operationId]})]);
 });
 try{
  const command=start('Owner outcome');await f.work.command(command);await until(async()=>(await f.persistence.work('task',command.taskId))?.status==='completed');
  assert.equal(rejectedUnverified,true);assert.equal((await f.persistence.work('task',childId))!.status,'failed');assert.equal((await f.persistence.work('snapshot')).tasks.length,2);
  assert.equal((await f.persistence.work('attempts',command.taskId)).filter(x=>x.adapter==='delegate_task').length,1);assert.deepEqual(f.faults,[]);
 }finally{await f.close();}
});

const derivedReport = (): ResearchWebResult => ({ kind: 'derived_public_web_research', status: 'completed', answer: 'Synthetic derived finding.', sources: [{url:'https://example.org/source'}], observations: [], model: 'gpt-6.1-sol', effort: 'low', serviceTier: 'default', receivedAt: new Date().toISOString(), qualifications: ['Not original publisher text.'], truncated: false, usage: {inputTokens:8,outputTokens:4,totalTokens:12,cost:null,billing:'subscription',accounting:'unknown'}, binding: {accountIdentity:'a'.repeat(64),catalogIdentity:'b'.repeat(64),codexVersion:'0.164.0'} });
function selectResearchOffer(request: Invocation) {
 const offer=JSON.parse(String(request.messages.at(-1)!.content)).knowledge.knowledgeOffer as KnowledgeOffer|undefined;
 return offer ? response(request,[proposal('select_knowledge',{offerId:offer.id,selections:[...offer.candidates.guidance,...offer.candidates.candidates].map(item=>({recordId:item.record.recordId,revisionId:item.record.revisionId,purpose:'Use current evidence.'})),exclusions:[],reviews:offer.changes.map(item=>({sequence:item.sequence,disposition:'applicable',reason:'Current fixture.'})),gaps:[]})]) : undefined;
}

test('derived research is admitted once and retained as a report rather than publisher original',async()=>{
 let calls=0,prepared=0,phase=0;
 const fullReport=derivedReport();fullReport.answer='An adequately documented derived finding. '.repeat(150)+'Final cited conclusion https://example.org/source';
 fullReport.observations=[{id:'native-1',query:'Synthetic public query',action:null,results:[{metadata:'native detail '.repeat(2100)}],truncated:false}];
 fullReport.sources=Array.from({length:50},(_,index)=>({url:`https://example.org/source/${index}`,title:'Source title '.repeat(12)}));fullReport.sources.push({url:'https://example.org/source',title:'Cited original'});
 const binding={model:'codex/gpt-6.1-sol',effort:'low' as const,serviceTier:'default' as const,fingerprint:'a'.repeat(64)};
 const f=await fixture(async request=>{
  const selection=selectResearchOffer(request);if(selection)return selection;
  assert.ok(request.tools?.some(tool=>tool.function.name==='research_web'));
  if(phase++===0)return response(request,[proposal('research_web',{question:'Compare two public sources.'})]);
  const observed=lastTool(request)!;assert.equal(observed.result.evidenceType,'assistant-derived-report');assert.equal(observed.result.publisherOriginal,false);
  assert.equal(observed.result.answer,fullReport.answer,'The next model request receives the complete modest answer despite bulky native metadata.');
  assert.deepEqual(observed.result.qualifications,fullReport.qualifications);
  assert.equal(observed.result.observationsOmitted,true);
  return response(request,[proposal('finish_task',{summary:'Compared public sources.',files:[],evidence:[observed.operationId]})]);
 },undefined,undefined,undefined,undefined,{researchWebAvailable:()=>true,prepareResearchWeb:async model=>{prepared++;assert.equal(model,binding.model);return binding;},researchWeb:async()=>{calls++;return fullReport;}});
 try{
  const command={...start('Read public sources.'),model:binding.model};await f.work.command(command);
  await until(async()=>(await f.persistence.work('task',command.taskId))?.status==='completed');
  const attempts=(await f.persistence.work('attempts',command.taskId)).filter(x=>x.adapter==='research_web');assert.equal(attempts.length,1);assert.equal(calls,1);assert.equal(prepared,1);assert.equal(attempts[0]!.outcome,'succeeded');
  assert.deepEqual(attempts[0]!.result,{...fullReport,evidenceType:'assistant-derived-report',publisherOriginal:false},'Canonical report and raw native metadata remain exact.');
  assert.equal((await f.persistence.work('snapshot')).tasks.length,1,'Research does not create a child task or scheduler job.');
  await f.work.refresh();await new Promise(resolve=>setTimeout(resolve,25));assert.equal(calls,1);assert.deepEqual(f.faults,[]);
 }finally{await f.close();}
});

test('research report completion reference delivers exact Markdown and caveats without rewriting the admitted reference',async()=>{
 const report=derivedReport();report.answer='# Result\n\nAção, 日本語 and 🙂. [Original](https://example.org/source)\n\n'+
  'An attributed supported finding. '.repeat(220)+'\n\nAccess limitation: one original was unavailable; this is a derived report, not publisher text.';
 const binding={model:'codex/gpt-6.1-sol',effort:'low' as const,serviceTier:'default' as const,fingerprint:'a'.repeat(64)};
 let phases=0,operationId='';
 const f=await fixture(async request=>{
  const selection=selectResearchOffer(request);if(selection)return selection;
  if(phases++===0)return response(request,[proposal('research_web',{question:'Compare public evidence and state material limits.'})]);
  if(phases===2){operationId=lastTool(request)!.operationId;return response(request,[proposal('finish_task',{summary:{researchOperationId:operationId},files:[],evidence:[operationId]})]);}
  return response(request,[proposal('finish_task',{summary:'The completion reference was rejected.',files:[],evidence:[operationId]})]);
 },undefined,undefined,undefined,undefined,{researchWebAvailable:()=>true,prepareResearchWeb:async()=>binding,researchWeb:async()=>report});
 try{
  const command={...start('Deliver the reviewed public report.'),model:binding.model};await f.work.command(command);
  await until(async()=>(await f.persistence.work('task',command.taskId))?.status==='completed');
  const task=(await f.persistence.work('task',command.taskId))!;
  assert.equal((task.continuation as {result:{summary:string}}).result.summary,report.answer);
  const history=await f.persistence.work('attempts',command.taskId),finish=history.find(attempt=>attempt.adapter==='finish_task'&&attempt.outcome==='succeeded')!;
  assert.deepEqual((finish.request as {summary:unknown}).summary,{researchOperationId:operationId});
  assert.equal((finish.result as {summary:string}).summary,report.answer);assert.equal(typeof (finish.result as {summary:unknown}).summary,'string');
  const finalModel=history.filter(attempt=>attempt.adapter==='model').at(-1)!;
  assert.deepEqual((finalModel.result as ModelAttempt).tools!.find(tool=>tool.name==='finish_task')!.arguments.summary,{researchOperationId:operationId});
  assert.ok(Buffer.byteLength(JSON.stringify((finish.request as {summary:unknown}).summary))<100);assert.equal(phases,2);assert.deepEqual(f.faults,[]);
 }finally{await f.close();}
});

test('research report completion reference rejects a partial report and preserves ordinary blocked text completion',async()=>{
 const report=derivedReport();report.truncated=true;
 const binding={model:'codex/gpt-6.1-sol',effort:'low' as const,serviceTier:'default' as const,fingerprint:'a'.repeat(64)};
 let phases=0,operationId='';
 const f=await fixture(async request=>{
  const selection=selectResearchOffer(request);if(selection)return selection;
  if(phases++===0)return response(request,[proposal('research_web',{question:'Read public evidence.'})]);
  if(phases===2){operationId=lastTool(request)!.operationId;return response(request,[proposal('finish_task',{summary:{researchOperationId:operationId},files:[],evidence:[operationId]})]);}
  const error=lastTool(request)!.result.error;assert.ok(typeof error==='string');assert.match(error,/untruncated/);
  return response(request,[proposal('finish_task',{outcome:'blocked',summary:'The retained report is partial; required evidence remains unavailable.',files:[],evidence:[operationId]})]);
 },undefined,undefined,undefined,undefined,{researchWebAvailable:()=>true,prepareResearchWeb:async()=>binding,researchWeb:async()=>report});
 try{
  const command={...start('Reject a partial completion reference.'),model:binding.model};await f.work.command(command);
  await until(async()=>(await f.persistence.work('task',command.taskId))?.status==='failed');
  const history=await f.persistence.work('attempts',command.taskId),finishes=history.filter(attempt=>attempt.adapter==='finish_task');
  assert.deepEqual(finishes.map(attempt=>attempt.outcome),['failed','succeeded']);
  assert.equal((finishes[0]!.result as {summary?:unknown}).summary,undefined);
  assert.equal((finishes[1]!.result as {summary:string}).summary,'The retained report is partial; required evidence remains unavailable.');
  assert.deepEqual(f.faults,[]);
 }finally{await f.close();}
});

for(const control of ['stop','erase'] as const)test(`derived research does not publish a late report after ${control}`,async()=>{
 let entered!:()=>void,finish!:()=>void,phase=0,calls=0;const started=new Promise<void>(resolve=>entered=resolve),released=new Promise<void>(resolve=>finish=resolve);
 const binding={model:'codex/gpt-6.1-sol',effort:'low' as const,serviceTier:'default' as const,fingerprint:'a'.repeat(64)};
 const f=await fixture(async request=>selectResearchOffer(request)??(phase++===0?response(request,[proposal('research_web',{question:'Read public evidence.'})]):waitingResponse(request)),undefined,undefined,undefined,undefined,{researchWebAvailable:()=>true,prepareResearchWeb:async()=>binding,researchWeb:async()=>{calls++;entered();await released;return derivedReport();}});
 try{
  const original=await f.persistence.knowledge('capture',{id:randomUUID(),causeId:randomUUID(),source:{kind:'source',origin:'owner',text:'Synthetic evidence selected for this research.'}});
  const command={...start('Read public evidence.'),model:binding.model};await f.work.command(command);await started;
  if(control==='stop'){const task=(await f.persistence.work('task',command.taskId))!;await f.work.command({kind:'stop',commandId:randomUUID(),taskId:task.id,revision:task.revision});}
  else{const db=new Database(join(f.directory,'ada.sqlite'));try{db.prepare('UPDATE payload SET deleted_at=?,inline_text=NULL,asset_path=NULL WHERE payload_id=(SELECT content_payload_id FROM knowledge_revision WHERE revision_id=?)').run(new Date().toISOString(),original.revisionId);}finally{db.close();}}
  finish();await until(async()=>{const attempt=(await f.persistence.work('attempts',command.taskId)).find(x=>x.adapter==='research_web');return Boolean(attempt&&attempt.outcome!=='pending');});
  const attempt=(await f.persistence.work('attempts',command.taskId)).find(x=>x.adapter==='research_web')!;assert.notEqual(attempt.outcome,'succeeded');assert.ok(!JSON.stringify(attempt.result).includes('Synthetic derived finding.'));assert.equal(calls,1);assert.deepEqual(f.faults,[]);
 }finally{finish();await f.close();}
});

test('derived research keeps uncertain process ownership and never replays failed teardown',async()=>{
 let calls=0;
 const binding={model:'codex/gpt-6.1-sol',effort:'low' as const,serviceTier:'default' as const,fingerprint:'a'.repeat(64)};
 const f=await fixture(async request=>selectResearchOffer(request)??response(request,[proposal('research_web',{question:'Read public evidence.'})]),undefined,undefined,undefined,undefined,{researchWebAvailable:()=>true,prepareResearchWeb:async()=>binding,researchWeb:async()=>{calls++;throw new CodexPublicWebReleaseError(derivedReport().usage);}});
 try{
  const command={...start('Read public evidence.'),model:binding.model};await f.work.command(command);
  await until(async()=>Boolean((await f.persistence.work('attempts',command.taskId)).find(x=>x.adapter==='research_web'&&x.outcome==='uncertain')));
  const attempt=(await f.persistence.work('attempts',command.taskId)).find(x=>x.adapter==='research_web')!;assert.equal(attempt.released,false);assert.ok(!JSON.stringify(attempt.result).includes('Synthetic derived finding.'));
  const db=new Database(join(f.directory,'ada.sqlite'));try{assert.ok((db.prepare('SELECT count(*) AS n FROM resource_claim WHERE attempt_id=?').get(attempt.id) as {n:number}).n>0);}finally{db.close();}
  await f.work.initialize();await f.work.refresh();await new Promise(resolve=>setTimeout(resolve,50));assert.equal(calls,1);assert.deepEqual(f.faults,[]);
 }finally{await f.close();}
});

for (const intent of ['run', 'pause', 'stop'] as const) test(`restart releases an interrupted browser read while preserving ${intent} intent`, async () => {
  const f = await fixture(async request => response(request, []));
  await f.work.close();
  let calls = 0;
  const resumed = new WorkCoordinator(f.persistence, {
    async invoke(raw: unknown) {
      const request = raw as Invocation;
      if (calls++ === 0) return response(request, [proposal('read_file', { path: 'evidence.txt' })]);
      return response(request, [proposal('finish_task', { summary: 'Recovered the released source read.', files: [], evidence: [lastTool(request)!.operationId] })]);
    },
    async attempt() { return undefined; }, cancel() {}, async contextWindow() { return undefined; },
  }, f.tools, 4, () => 5);
  const faults: unknown[] = []; resumed.on('fault', error => faults.push(error));
  try {
    const command = start('Continue research after an interrupted source read.');
    await mkdir(join(f.directory, 'workspaces', command.taskId), { recursive: true });
    await writeFile(join(f.directory, 'workspaces', command.taskId, 'evidence.txt'), 'Retained fixture evidence.');
    await f.persistence.work('apply', command);
    const claim = (await f.persistence.work('claim'))!;
    const { attempt } = await f.persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'browser_open', request: { url: 'https://fixture.invalid/' }, resources: [] }, randomUUID());
    await f.persistence.work('markSent', claim, attempt.id);
    await f.persistence.work('observe', { id: randomUUID(), attemptId: attempt.id, outcome: 'uncertain', released: true, result: { error: 'Execution context was destroyed.' } });
    if (intent !== 'run') {
      const task = (await f.persistence.work('task', command.taskId))!;
      await f.persistence.work('apply', { commandId: randomUUID(), kind: intent, taskId: task.id, revision: task.revision });
    }
    await resumed.initialize(); await resumed.refresh();
    if (intent === 'run') {
      try { await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed'); }
      catch (error) { const task = await f.persistence.work('task', command.taskId); throw new Error(JSON.stringify({ status: task?.status, waitReason: task?.waitReason, calls, faults: faults.map(String) }), { cause: error }); }
    }
    else await new Promise(resolve => setTimeout(resolve, 100));
    const task = (await f.persistence.work('task', command.taskId))!;
    assert.equal(task.intent, intent);
    assert.equal(calls > 0, intent === 'run');
    const retained = (await f.persistence.work('attempts', command.taskId)).find(item => item.id === attempt.id)!;
    assert.equal(retained.outcome, 'failed'); assert.equal(retained.released, true);
    assert.deepEqual(faults, []);
  } finally { await resumed.close(); await f.close(); }
});

test('ordinary task steps do not repeatedly fetch lifecycle cleanup inventory', async t => {
  let phase = 0;
  const f = await fixture(async request => {
    if (phase++ === 0) return response(request, [proposal('write_file', { path: 'sample.txt', text: 'Synthetic evidence.', expectedHash: null })]);
    if (phase < 4) return response(request, [proposal('read_file', { path: 'sample.txt' })]);
    return response(request, [proposal('finish_task', { summary: 'Read the sample.', files: [], evidence: [lastTool(request)!.operationId] })]);
  });
  try {
    const requests = t.mock.method(f.persistence, 'work');
    const command = start('Read a synthetic sample.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.ok(requests.mock.calls.filter(call => call.arguments[0] === 'maintenanceTasks').length <= 1, 'The cleanup interval must be checked before loading lifecycle metadata.');
  } finally { await f.close(); }
});

test('public source reads retain exact originals without interrupting the task with artifact reviews', async () => {
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<html><main><h1>Official fixture</h1><p>Verified version 4.2.</p></main></html>'); });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/source`;
  let phase = 0; const sources: { recordId: string; revisionId: string }[] = [], observations: string[] = [];
  const f = await fixture(async request => {
    if (phase++ > 0) {
      const result = (lastTool(request)!.result.sources as { ok: boolean; text: string; retrievedAt: string; retained: { source: { recordId: string; revisionId: string } } }[])[0]!; assert.equal(result.ok, true);
      assert.match(result.text, /Verified version 4.2/); sources.push(result.retained.source); observations.push(result.retrievedAt);
      const block = JSON.parse(request.messages.at(-1)!.content as string);
      assert.equal(block.knowledge.knowledgeOffer, undefined, 'Raw response retention does not invalidate selected context.');
    }
    return response(request, phase < 3 ? [proposal('read_web_sources', { sources: [{ url }] })] : [proposal('finish_task', { summary: 'Verified the original source twice.', files: [], evidence: [lastTool(request)!.operationId] })]);
  });
  try {
    const command = start('Verify a public source.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(sources.length, 2); assert.deepEqual(sources[0], sources[1], 'Unchanged bytes reuse the immutable document.');
    assert.notEqual(observations[0], observations[1], 'Separate HTTP receipts retain their own retrieval times.');
    const reads=(await f.persistence.work('attempts',command.taskId)).filter(attempt=>attempt.adapter==='read_web_sources');
    assert.equal(reads.length,2);assert.notEqual(reads[0]!.id,reads[1]!.id);
    for (const source of sources) {
      const retained = await f.persistence.knowledge('inspect', source.recordId, source.revisionId);
      assert.equal(retained?.content.kind, 'source'); assert.match(JSON.stringify(retained?.content), /Verified version 4.2/);
    }
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); }
});

test('history paging preserves a pending knowledge offer until the model selects it', async () => {
  const offers = new Set<string>(); let operationId = '', pages = 0, calls = 0, last = '';
  const f = await fixture(async request => {
    calls++; last = String(request.messages.filter(message => message.role === 'tool').at(-1)?.content).slice(0, 400);
    const offer = JSON.parse(String(request.messages.at(-1)!.content)).knowledge.knowledgeOffer as KnowledgeOffer | undefined;
    if (offer) {
      offers.add(offer.id);
      const prior = request.messages.filter(message => message.role === 'tool').at(-1);
      const page = prior ? JSON.parse(String(prior.content)) : undefined;
      if (page?.kind === 'evidence') pages++;
      if (!page || page.kind !== 'evidence' || page.nextOffset !== null) return response(request, [proposal('read_task_history', { operationId, offset: page?.nextOffset ?? 0, ...(page?.hash ? { hash: page.hash } : {}) })]);
      return response(request, [proposal('select_knowledge', { offerId: offer.id, selections: [], exclusions: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, reason: 'Unrelated fixture context.' })), reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'irrelevant', reason: 'Unrelated fixture context.' })), gaps: [] })]);
    }
    return response(request, [proposal('finish_task', { summary: 'Read the retained observation.', files: [], evidence: [operationId] })]);
  });
  try {
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Retained observation fixture context.' } });
    const command = start('Read the retained observation fixture.'); await f.persistence.work('apply', command);
    const claim = (await f.persistence.work('claim'))!;
    const { attempt } = await f.persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'read_file', request: { path: 'observed.txt' }, resources: [] }, randomUUID()); operationId = attempt.operationId;
    await f.persistence.work('markSent', claim, attempt.id);
    await f.persistence.work('observe', { id: randomUUID(), attemptId: attempt.id, outcome: 'succeeded', released: true, result: { text: 'x'.repeat(21000) } });
    await f.persistence.work('abandon', claim); await f.work.refresh();
    try { await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed'); }
    catch (error) { const task = await f.persistence.work('task', command.taskId); throw new Error(JSON.stringify({ status: task?.status, reason: task?.waitReason, offers: [...offers], pages, calls, last, faults: f.faults.map(String) }), { cause: error }); }
    assert.equal(pages, 3); assert.equal(offers.size, 1, 'A read-only history page must not manufacture a fresh context offer.'); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a failed source read reaches the model and a different source can finish the task', { timeout: 30000 }, async () => {
  const server = createServer((request, reply) => { if (request.url === '/reset') { request.socket.destroy(); return; } reply.setHeader('Content-Type', 'text/html'); reply.end('<title>Source</title><main>The sample result is 42.</main>'); });
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done)); const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  let observedFailure = false;
  const browsers = new BrowserTools(async () => chromium.launch({ channel: 'msedge', headless: true }));
  const f = await fixture(async request => {
    if (!request.tools?.some(tool => tool.function.name === 'browser_open')) return response(request, [proposal('discover_tools', { families: ['browser'] })]);
    const last = lastTool(request);
    if (last?.result.code === 'browser_read_failed') { observedFailure = true; return response(request, [proposal('browser_open', { url: base + '/good' })]); }
    if (last?.result.retained) return response(request, [proposal('finish_task', { summary: 'The sample result is 42.', files: [], evidence: [last.operationId] })]);
    return response(request, [proposal('browser_open', { url: base + '/reset' })]);
  }, undefined, undefined, browsers);
  try {
    const command = start('Read the sample result from a source.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed', 20000);
    assert.equal(observedFailure, true); assert.deepEqual(f.faults, []);
    const attempts = await f.persistence.work('attempts', command.taskId); assert.equal(attempts.filter(a => a.adapter === 'browser_open').length, 2);
    assert.ok(attempts.every(a => a.outcome !== 'uncertain'));
  } finally { await f.close(); server.closeAllConnections(); await new Promise<void>(done => server.close(() => done())); }
});

test('a completed-task follow-up reaches the model with retained context and never replays its actions',async()=>{
 let inherited=false,finishes=0;
 const f=await fixture(async request=>{
  const block=JSON.parse(request.messages.at(-1)!.content as string) as {knowledge:{knowledgeOffer?:KnowledgeOffer}};
  const offer=block.knowledge.knowledgeOffer;
  if(offer)return response(request,[proposal('select_knowledge',{offerId:offer.id,selections:[...offer.candidates.guidance,...offer.candidates.candidates].map(item=>({recordId:item.record.recordId,revisionId:item.record.revisionId,purpose:'Use retained evidence.'})),exclusions:[],reviews:offer.changes.map(item=>({sequence:item.sequence,disposition:'applicable',reason:'Inspect current evidence.'})),gaps:[]})]);
  const followup=request.messages[1]!.content==='Explain that total per person.';
  if(followup){
   const context=request.messages.find(message=>message.role==='user'&&typeof message.content==='string'&&message.content.includes('previousTaskContext'));
   assert.ok(context);assert.ok(JSON.stringify(context).includes('Verified total: 42.'));
   assert.equal(request.messages.filter(message=>message.role==='assistant'&&message.tool_calls?.some(call=>call.function.name==='finish_task')).length,0,'Old proposals must be data, not a native execution frame.');
   inherited=true;
  }
  finishes++;return response(request,[proposal('finish_task',{summary:followup?'21 per person.':'Verified total: 42.',files:[],evidence:[]})]);
 });
 try{
  const original=start('Calculate a total from already supplied fixture evidence.');await f.work.command(original);
  await until(async()=>(await f.persistence.work('task',original.taskId))?.status==='completed');
  const source=(await f.persistence.work('task',original.taskId))!,commandId=randomUUID(),content='Explain that total per person.';
  await f.persistence.accept({version:1,commandId,conversationId:'main',content});
  const request={id:randomUUID(),model:'fixture',messages:[{role:'user' as const,content}],tools:[]};
  await f.persistence.interpretation('prepare',commandId,request);
  const handling=await f.persistence.interpretation('commit',commandId,request.id,[{kind:'start',goal:content,contextFrom:{taskId:source.id,revision:source.revision},span:{start:0,end:content.length,quote:content}}]);
  await f.work.refresh();
  await until(async()=>(await f.persistence.work('task',handling.taskIds[0]!))?.status==='completed');
  assert.equal(inherited,true);assert.equal(finishes,2);
  assert.equal(((await f.persistence.work('task',source.id))!.continuation as {result:{summary:string}}).result.summary,'Verified total: 42.');
  assert.deepEqual(f.faults,[]);
 }finally{await f.close();}
});

test('a pending owner message holds an existing finish receipt without another model call', async () => {
  let complete!: () => void, entered!: () => void, calls = 0;
  const gate = new Promise<void>(resolve => { complete = resolve; });
  const invoking = new Promise<void>(resolve => { entered = resolve; });
  const f = await fixture(async request => {
    calls++;
    return response(request, [proposal('finish_task', { summary: 'Verified the fixture.', files: [], evidence: [] })]);
  });
  const execute = f.tools.execute.bind(f.tools);
  f.tools.execute = async (...args) => {
    const result = await execute(...args);
    if (args[2] === 'finish_task') { entered(); await gate; }
    return result;
  };
  try {
    const command = start('Finish only after newer owner input has been interpreted.');
    await f.work.command(command); await invoking;
    const source = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'Also inspect this detail.', targetTaskId: command.taskId };
    await f.persistence.accept(source); complete();
    await until(async () => (await f.persistence.work('task', command.taskId))?.waitReason === 'Reading your newer message before finishing.');
    const before = await f.persistence.work('attempts', command.taskId);
    assert.equal(before.filter(attempt => attempt.adapter === 'finish_task').length, 1);
    assert.equal(calls, 1);
    const request = { id: randomUUID(), model: 'fixture', messages: [{ role: 'user' as const, content: source.content }], tools: [] };
    await f.persistence.interpretation('prepare', source.commandId, request);
    await f.persistence.interpretation('fail', source.commandId, request.id, 'Fixture interpretation failure.');
    await f.work.refresh();
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(calls, 1, 'Finishing reuses the retained successful receipt');
    assert.equal((await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'finish_task').length, 1);
    assert.deepEqual(f.faults, []);
  } finally { complete(); await f.close(); }
});

test('paged memory inspection discovers omitted interpretations and retains their exposure', async () => {
  let sourceId = '', cursor = 0, inspecting = false;
  const discovered = new Set<string>();
  const f = await fixture(async request => {
    const context = JSON.parse(request.messages.at(-1)!.content as string);
    const offer = context.knowledge?.knowledgeOffer as KnowledgeOffer | undefined;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id,
      selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Inspect the original and its connections.' })),
      exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'irrelevant', reason: 'Preexisting fixture.' })), gaps: [] })]);
    if (inspecting) {
      const result = JSON.parse(String(request.messages.filter(message => message.role === 'tool').at(-1)!.content));
      assert.ok(result.nodes.length <= 4);
      for (const node of result.nodes) if (node.recordId !== sourceId) discovered.add(node.recordId);
      if (result.nextCursor === null) return response(request, [proposal('finish_task', { summary: 'Inspected every connection page.', files: [], evidence: [] })]);
      cursor = result.nextCursor;
    }
    inspecting = true;
    return response(request, [proposal('inspect_knowledge', { recordId: sourceId, connectionsAfter: cursor, connectionLimit: 3 })]);
  });
  try {
    const source = await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Observation document.' } });
    sourceId = source.recordId;
    const records = await f.persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: Array.from({ length: 10 }, (_, index) => ({
      recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement' as const, mode: 'inference' as const, text: `Observation distinct fact ${index}.`, uncertainty: 'tentative' as const,
        scope: { mode: 'unknown' as const, basis: 'inferred' as const, description: '', entities: [] } },
      links: [{ role: 'derived_from' as const, recordId: source.recordId, revisionId: source.revisionId }] })) });
    const command = start('Inspect Observation connections.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.deepEqual(discovered, new Set(records.map(record => record.recordId)));
    assert.deepEqual(f.faults, []);
    assert.ok((await f.persistence.deletionPlan([records[9]!.recordId])).taskIds.includes(command.taskId), 'Connection exposure survives outside the ranked offer.');
  } finally { await f.close(); }
});

test('idle maintenance receives completed tasks and authorizes only released completed work', async t => {
  const f = await fixture(async request => response(request, [proposal('finish_task', { summary: 'Finished', files: [], evidence: [] })]));
  try {
    const requests = t.mock.method(f.persistence, 'work');
    let inspected = false, loadedHistory = false;
    f.tools.cleanupChangesDue = () => true;
    f.tools.cleanupChanges = async (tasks, authorize) => {
      const completed = tasks.find(task => task.status === 'completed');
      if (completed) {
        const before = requests.mock.callCount();
        assert.equal(await authorize(completed.id), true);
        loadedHistory ||= requests.mock.calls.slice(before).some(call => call.arguments[0] === 'attempts');
        assert.equal(await authorize(randomUUID()), false);
        inspected = true;
      }
      return { removed: [], skipped: [], errors: [] };
    };
    await f.work.command(start('Complete the fixture without external effects.'));
    await until(async () => inspected);
    assert.equal(loadedHistory, false, 'Cleanup authorization must not load retained prompts and tool results.');
  } finally { await f.close(); }
});

test('routine maintenance receives lifecycle metadata without retained model history', async () => {
  const f = await fixture(async request => response(request, [proposal('finish_task', { summary: 'Finished', files: [], evidence: [] })]));
  let observed: unknown[] = [];
  try {
    f.tools.cleanupChangesDue = () => true;
    f.tools.cleanupChanges = async tasks => {
      if (tasks.some(task => task.status === 'completed')) observed = tasks;
      return { removed: [], skipped: [], errors: [] };
    };
    await f.work.command(start('Complete without loading unrelated retained histories for maintenance.'));
    await until(async () => observed.length > 0);
    assert.ok(observed.every(task => task !== null && typeof task === 'object' && !Object.hasOwn(task, 'continuation')), 'Maintenance must not transfer full task continuations from storage.');
  } finally { await f.close(); }
});

for (const pause of [false, true]) test(`owned cleanup finishes before inference and ${pause ? 'Pause revokes its claim' : 'keeps its exact claim'}`, async () => {
  let release!: () => void, entered = false, calls = 0;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture(async request => { calls++; return waitingResponse(request); });
  let recheck!: () => Promise<boolean>;
  f.tools.cleanupClaimChanges = async (task, claim, authorize) => {
    if (!entered) {
      assert.equal(task.generation, claim.generation); assert.equal(task.revision, claim.revision);
      assert.equal(await authorize(task.id), true); assert.equal(await authorize(randomUUID()), false);
      recheck = () => authorize(task.id); entered = true; await gate;
    }
    return { removed: [], skipped: [], errors: [] };
  };
  try {
    const command = start('Wait for safe generated-cache maintenance.');
    await f.work.command(command); await until(async () => entered);
    assert.equal(calls, 0);
    if (pause) {
      const task = (await f.persistence.work('task', command.taskId))!;
      await f.work.command({ kind: 'pause', taskId: task.id, revision: task.revision, commandId: randomUUID() });
      assert.equal(await recheck(), false);
    } else assert.equal(await recheck(), true);
    release();
    if (!pause) await until(async () => calls > 0);
    else { await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(calls, 0); }
    assert.deepEqual(f.faults, []);
  } finally { release(); await f.close(); }
});

test('owned cleanup refuses an unreleased task operation before the next model call', async () => {
  let checked = false;
  const f = await fixture(async request => waitingResponse(request));
  f.tools.cleanupClaimChanges = async (task, claim, authorize) => {
    if (!checked) {
      const attempt = (await f.persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'run_shell', request: { script: 'Fixture only. Never executed.' }, resources: [] }, randomUUID())).attempt;
      assert.equal(await authorize(task.id), false);
      await f.persistence.work('observe', { id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true, result: { fixture: true } });
      assert.equal(await authorize(task.id), true); checked = true;
    }
    return { removed: [], skipped: [], errors: [] };
  };
  try {
    await f.work.command(start('Preserve paths still owned by a process.'));
    await until(async () => checked); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('maintenance can clean a completed task while unrelated inference remains active', async () => {
  let release!: () => void, entered = false, inspected = false;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const f = await fixture(async request => {
    if (request.messages.some(message => message.role === 'user' && message.content === 'Keep unrelated inference active.')) { entered = true; await gate; }
    return response(request, [proposal('finish_task', { summary: 'Finished', files: [], evidence: [] })]);
  });
  const active = start('Keep unrelated inference active.');
  try {
    f.tools.cleanupChangesDue = () => true;
    f.tools.cleanupChanges = async (tasks, authorize) => {
      const completed = tasks.find(task => task.status === 'completed');
      if (completed && entered) {
        assert.equal(await authorize(completed.id), true);
        assert.equal(await authorize(active.taskId), false);
        inspected = true;
      }
      return { removed: [], skipped: [], errors: [] };
    };
    await f.work.command(active); await until(async () => entered);
    await f.work.command(start('Complete independently.')); await until(async () => inspected);
    assert.equal((await f.persistence.work('task', active.taskId))?.status, 'running');
  } finally { release(); await f.close(); }
});

test('maintenance leases only its task and owner resume revokes removal authorization', async () => {
  let release!: () => void, entered = false, held = false, leasedInvocations = 0;
  let recheck!: () => Promise<boolean>;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const leasedGoal = 'Run after cleanup releases its lease.', leased = start(leasedGoal);
  const f = await fixture(async request => {
    const offer = (JSON.parse(request.messages.at(-1)!.content as string) as { knowledge?: { knowledgeOffer?: KnowledgeOffer } }).knowledge?.knowledgeOffer;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id, selections: [],
      exclusions: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, reason: 'Unrelated fixture outcomes.' })),
      reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'irrelevant', reason: 'Unrelated fixture outcomes.' })), gaps: [] })]);
    if (request.messages.some(message => message.role === 'user' && message.content === leasedGoal)) leasedInvocations++;
    return response(request, [proposal('finish_task', { summary: 'Finished', files: [], evidence: [] })]);
  });
  try {
    await f.persistence.work('apply', leased);
    const ready = (await f.persistence.work('task', leased.taskId))!;
    await f.persistence.work('apply', { kind: 'pause', taskId: ready.id, revision: ready.revision, commandId: randomUUID() });
    f.tools.cleanupChangesDue = () => true;
    f.tools.cleanupChanges = async (_tasks, authorize) => {
      if (!held) {
        held = true;
        assert.equal(await authorize(leased.taskId), true);
        recheck = () => authorize(leased.taskId); entered = true; await gate;
      }
      return { removed: [], skipped: [], errors: [] };
    };
    const other = start('Complete while maintenance holds a different task.');
    await f.work.command(other); await until(async () => entered);
    const paused = (await f.persistence.work('task', leased.taskId))!;
    await f.work.command({ kind: 'resume', taskId: paused.id, revision: paused.revision, commandId: randomUUID() });
    const independent = start('Complete independently of the held task.'); await f.work.command(independent);
    await until(async () => (await f.persistence.work('task', independent.taskId))?.status === 'completed');
    assert.equal(leasedInvocations, 0); assert.equal(await recheck(), false);
    release(); await until(async () => (await f.persistence.work('task', leased.taskId))?.status === 'completed');
    assert.ok(leasedInvocations > 0);
  } finally { release(); await f.close(); }
});

for (const boundary of ['suspend', 'close'] as const) test(`${boundary} waits for idle cleanup to release its persistence use`, async () => {
  const f = await fixture(async request => response(request, []));
  let release!: () => void;
  try {
    let entered = false, completed = false;
    const pending = new Promise<void>(resolve => { release = resolve; });
    f.tools.cleanupChangesDue = () => true;
    f.tools.cleanupChanges = async () => { entered = true; await pending; return { removed: [], skipped: [], errors: [] }; };
    await f.work.refresh();
    await until(async () => entered);
    const stop = f.work[boundary]().then(() => { completed = true; });
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(completed, false);
    release(); await stop;
    assert.equal(completed, true);
  } finally { release?.(); await f.close(); }
});

test('invalid completion evidence returns bounded usable operation IDs without another history scan', async () => {
  let phase = 0, observed = '';
  const f = await fixture(async request => {
    if (phase++ === 0) return response(request, [proposal('read_file', { path: 'evidence.txt' })]);
    if (phase === 2) {
      observed = lastTool(request)!.operationId;
      return response(request, [proposal('finish_task', { summary: 'Read file', files: [], evidence: ['invented-id'] })]);
    }
    const error = lastTool(request)!.result.error;
    assert.equal(lastTool(request)!.result.code, 'invalid_completion_evidence');
    assert.deepEqual(lastTool(request)!.result.successfulOperations, [{ operationId: observed, adapter: 'read_file' }]);
    assert.equal(typeof error, 'string');
    if (typeof error !== 'string') throw new Error('Missing completion rejection');
    assert.match(error, /Completion evidence must/);
    assert.ok(error.includes(observed), 'The rejection should include the successful read operation ID.');
    return response(request, [proposal('finish_task', { summary: 'Read file', files: [], evidence: [observed] })]);
  });
  try {
    const command = start('Read the retained fixture.');
    await mkdir(join(f.directory, 'workspaces', command.taskId), { recursive: true });
    await writeFile(join(f.directory, 'workspaces', command.taskId, 'evidence.txt'), 'Verified fixture');
    await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    const attempts = await f.persistence.work('attempts', command.taskId);
    assert.deepEqual(attempts.filter(a => a.adapter === 'finish_task').map(a => a.outcome), ['failed', 'succeeded']);
    assert.equal(attempts.filter(a => a.adapter === 'read_task_history').length, 0);
  } finally { await f.close(); }
});

test('automatic review inspects processing before readiness and repairs stale context without external effects', async () => {
  let attemptedStale = false, inspectedBeforeReady = false, staleId = '';
  const f = await fixture(async request => {
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer; activation?: { records: import('../packages/protocol/src/knowledge.ts').KnowledgeRevision[] } } };
    const offer = block.knowledge.knowledgeOffer;
    const outputs = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content as string));
    if (offer && !attemptedStale) {
      attemptedStale = true;
      const decision = { offerId: offer.id, selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Try stale context.' })), exclusions: [], reviews: [], gaps: [] };
      assert.equal(new Ajv({ strict: false }).compile(request.tools!.find(tool => tool.function.name === 'select_knowledge')!.function.parameters)(decision), true);
      // Stable provider schemas validate shape; persistence rejects stale offer contents.
      return response(request, [proposal('select_knowledge', decision)]);
    }
    if (offer && !inspectedBeforeReady) {
      assert.ok(outputs.some(value => value.error?.includes('needs processing review')));
      assert.ok(request.tools?.some(tool => tool.function.name === 'inspect_knowledge_processing'));
      inspectedBeforeReady = true; return response(request, [proposal('inspect_knowledge_processing', {})]);
    }
    if (offer) {
      const candidates = [...offer.candidates.guidance, ...offer.candidates.candidates];
      return response(request, [proposal('select_knowledge', { offerId: offer.id,
        selections: candidates.filter(item => !item.record.needsReview).map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Use current original evidence.' })),
        exclusions: candidates.filter(item => item.record.needsReview).map(item => ({ recordId: item.record.recordId, reason: 'Inspect this stale interpretation as repair material, not actionable guidance.' })),
        reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Use the corrected original source.' })), gaps: [] })]);
    }
    const saved = outputs.find(value => value.result?.reviewed === 1);
    if (saved) return response(request, [proposal('finish_task', { summary: 'Repaired the stale scoped report instruction.', files: [], evidence: [saved.operationId] })]);
    const queue = outputs.find(Array.isArray) as { recordId: string; revisionId: string; causeSequence: number; reason: string }[];
    const original = block.knowledge.activation!.records.find(record => record.content.kind === 'source' && record.content.text === 'Use annual totals for this report.')!;
    assert.equal(original.content.kind, 'source');
    if (original.content.kind !== 'source') throw new Error('The current source is required.');
    const pending = queue.filter(record => record.recordId === staleId && record.reason === 'evidence-changed');
    assert.equal(pending.length, 1);
    return response(request, [proposal('revise_knowledge', { changes: [{ recordId: staleId, baseRevisionId: pending[0]!.revisionId,
      content: { kind: 'statement', mode: 'instruction', text: original.content.text, uncertainty: 'asserted', scope: { mode: 'contextual', basis: 'explicit', description: 'This report.', entities: [] } },
      links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId, span: { start: 0, end: original.content.text!.length, quote: original.content.text } }] }],
      reviews: pending.map(({ causeSequence, recordId, revisionId, reason }) => ({ causeSequence, recordId, revisionId, reason, rationale: 'The corrected owner source now requires annual totals only for this report.' })) })]);
  });
  try {
    const capture = { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source' as const, origin: 'owner' as const, text: 'Use quarterly totals for this report.', external: { namespace: 'ada/review-progress-fixture', id: randomUUID() } } };
    const original = await f.persistence.knowledge('capture', capture); staleId = randomUUID();
    assert.equal(original.content.kind, 'source');
    if (original.content.kind !== 'source') throw new Error('The original source is required.');
    await f.persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: staleId, revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'instruction', text: original.content.text, uncertainty: 'asserted', scope: { mode: 'contextual', basis: 'explicit', description: 'This report.', entities: [] } },
      links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId, span: { start: 0, end: original.content.text.length, quote: original.content.text } }] }] });
    await f.persistence.knowledge('capture', { ...capture, id: randomUUID(), baseRevisionId: original.revisionId, source: { ...capture.source, text: 'Use annual totals for this report.' } });
    const task = (await f.persistence.reviews('schedule', 'fixture'))!; assert.ok(task); await f.work.refresh();
    await until(async () => (await f.persistence.work('task', task.id))?.status === 'completed').catch(async error => {
      const state = await f.persistence.work('task', task.id), continuation = state?.continuation as { messages?: ChatMessage[] } | null;
      throw new Error(`${error.message}: ${JSON.stringify({ status: state?.status, waitReason: state?.waitReason, faults: f.faults.map(String), last: continuation?.messages?.slice(-2) })}`);
    });
    assert.ok(inspectedBeforeReady); assert.equal((await f.persistence.knowledge('inspect', staleId))!.needsReview, false);
    assert.deepEqual(f.faults, []);
    assert.ok((await f.persistence.work('attempts', task.id)).every(attempt => ['model', 'revise_knowledge', 'finish_task'].includes(attempt.adapter)));
  } finally { await f.close(); }
});
async function until(predicate: () => Promise<boolean>, timeout = 7000) {
  const end = Date.now() + timeout;
  while (!await predicate()) { if (Date.now() >= end) throw new Error('Expected task state did not arrive.'); await new Promise(resolve => setTimeout(resolve, 10)); }
}
function lastTool(request: Invocation): { operationId: string; outcome: string; result: Record<string, unknown>; resultOmitted?: boolean; retrieval?: unknown } | undefined {
  const message = request.messages.filter(message => message.role === 'tool').at(-1);
  return message ? JSON.parse(message.content as string) : undefined;
}

test('an automatic review that keeps inspecting stops its batch while later evidence can continue', { timeout: 25000 }, async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id,
      selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Review the trigger evidence.' })),
      exclusions: [], reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'applicable', reason: 'Inspect this batch.' })), gaps: [] })]);
    return response(request, [proposal('read_task_history', {})]);
  });
  try {
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'New automatic review evidence.' } });
    const review = (await f.persistence.reviews('schedule', 'fixture'))!;
    const claim = (await f.persistence.work('claim'))!;
    // Resume near the persisted limit. Storage coverage verifies the configured admissions;
    // this test checks the coordinator's last calls and terminal transition.
    for (let index = 0; index < 13; index++) {
      const { attempt } = await f.persistence.work('admit', claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'model', request: {}, resources: [] }, randomUUID());
      await f.persistence.work('markSent', claim, attempt.id);
      await f.persistence.work('observe', { id: randomUUID(), attemptId: attempt.id, outcome: 'failed', released: true, result: {}, retryAt: new Date(0).toISOString() });
    }
    await f.persistence.work('abandon', claim); await f.work.refresh();
    await until(async () => (await f.persistence.work('task', review.id))?.status === 'failed');
    assert.equal(calls, 3); assert.deepEqual(await f.persistence.work('reviewBudget', review.id), { used: 16, limit: 16 });
    assert.equal((await f.persistence.work('task', review.id))?.waitReason?.includes('batch limit'), true);
    assert.deepEqual(f.faults, []);
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Later independent evidence.' } });
    assert.ok(await f.persistence.reviews('schedule', 'fixture'));
  } finally { await f.close(); }
});

test('siblings exchange an observation and verified binary result through the actual task loop', { timeout: 20_000 }, async () => {
  let producerId = '', consumerId = '', peerSeen = false;
  const f = await fixture(async request => {
    const goal = request.messages[1]?.content;
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id,
      selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Verify sibling results.' })), exclusions: [],
      reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'applicable', reason: 'Observed delegated result.' })), gaps: [] })]);
    const outputs = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content as string));
    if (goal === 'Combine binary siblings') {
      const producer = outputs.find(value => value.result?.goal === 'Produce binary');
      if (!producer) return response(request, [proposal('delegate_task', { goal: 'Produce binary' })]);
      producerId = producer.result.taskId;
      const consumer = outputs.find(value => value.result?.goal === 'Verify sibling binary');
      if (!consumer) return response(request, [proposal('delegate_task', { goal: 'Verify sibling binary', dependencies: [producerId] })]);
      consumerId = consumer.result.taskId;
      const joined = outputs.find(value => value.result?.children);
      if (!joined) return response(request, [proposal('await_child_tasks', {})]);
      return response(request, [proposal('finish_task', { summary: 'Both siblings verified the binary result.', files: [], evidence: [] })]);
    }
    if (goal === 'Produce binary') {
      await until(async () => !!consumerId);
      if (!outputs.some(value => value.result?.exitCode !== undefined)) return response(request, [proposal('run_shell', { script: "[IO.File]::WriteAllBytes((Join-Path (Get-Location) 'binary.bin'), [byte[]](1,0,2,255))" })]);
      const file = outputs.find(value => value.result?.path === 'binary.bin');
      if (!file) return response(request, [proposal('inspect_file', { path: 'binary.bin' })]);
      const coordination = outputs.find(value => value.result?.parent);
      if (!coordination) return response(request, [proposal('inspect_task_coordination', {})]);
      const sent = outputs.find(value => value.result?.toTaskId === consumerId);
      if (!sent) {
        const target = coordination.result.tasks.find((task: { id: string }) => task.id === consumerId);
        return response(request, [proposal('send_task_message', { taskId: consumerId, revision: target.revision, parentRevision: coordination.result.parent.revision, message: 'Check my delivered four-byte binary, including its zero byte.' })]);
      }
      return response(request, [proposal('finish_task', { summary: 'Produced a checked binary.', files: [file.result], evidence: [file.operationId] })]);
    }
    peerSeen ||= request.messages.some(message => typeof message.content === 'string' && message.content.includes('peerObservations') && message.content.includes('zero byte'));
    const coordination = outputs.find(value => value.result?.parent);
    if (!coordination) return response(request, [proposal('inspect_task_coordination', {})]);
    const copied = outputs.find(value => value.result?.sourceTaskId === producerId);
    if (!copied) {
      const producer = coordination.result.tasks.find((task: { id: string }) => task.id === producerId), file = producer.result.files[0];
      return response(request, [proposal('copy_task_artifact', { taskId: producerId, revision: producer.revision, ...file, destination: 'verified.bin' })]);
    }
    return response(request, [proposal('finish_task', { summary: 'Verified the sibling binary.', files: [{ path: copied.result.path, hash: copied.result.hash, bytes: copied.result.bytes }], evidence: [copied.operationId] })]);
  });
  try {
    const command = start('Combine binary siblings'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed', 15_000);
    assert.deepEqual(await readFile(join(f.directory, 'workspaces', consumerId, 'verified.bin')), Buffer.from([1, 0, 2, 255]));
    assert.equal(peerSeen, true); assert.deepEqual(f.faults, []);
    assert.equal((await f.persistence.work('coordination', command.taskId)).messages.length, 1);
  } finally { await f.close(); }
});

test('an owner question waits without polling and continues after the answer', async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    return response(request, [calls === 1 ? proposal('ask_owner', { question: 'Which tint should I use?' }) : proposal('finish_task', { summary: 'Used the requested tint.', files: [], evidence: [] })]);
  });
  try {
    const command = start('Restore the chat tint'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    const task = (await f.persistence.work('task', command.taskId))!;
    assert.equal((task.continuation as { ownerQuestion: string }).ownerQuestion, 'Which tint should I use?');
    await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(calls, 1);
    await f.work.command({ kind: 'steer', commandId: randomUUID(), taskId: task.id, revision: task.revision, goal: 'Use #151515 for the chat tint.' });
    await until(async () => (await f.persistence.work('task', task.id))?.status === 'completed');
    assert.equal(calls, 2); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('choice answers resume the waiting model directly with the original goal and context', async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    if (calls === 1) return response(request, [proposal('ask_owner', { question: 'Which theme?', mode: 'single', options: [{ label: 'Dark', description: 'Near-black background.' }, { label: 'Light' }] })]);
    assert.ok(request.messages.some(message => typeof message.content === 'string' && message.content.includes('Keep the original task goal')));
    assert.ok(request.messages.some(message => typeof message.content === 'string' && message.content.includes('"selections":["Dark"]')));
    return response(request, [proposal('finish_task', { summary: 'Used Dark.', files: [], evidence: [] })]);
  });
  try {
    const command = start('Keep the original task goal'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    const task = (await f.persistence.work('task', command.taskId))!;
    const question = task.continuation as { ownerQuestionId: string; ownerQuestionMode: string };
    assert.equal(question.ownerQuestionMode, 'single');
    await f.work.command({ kind: 'answer', commandId: randomUUID(), taskId: task.id, revision: task.revision, questionId: question.ownerQuestionId, answer: { selections: ['Dark'], text: '' } });
    await until(async () => (await f.persistence.work('task', task.id))?.status === 'completed');
    assert.equal(calls, 2); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a blocked finish keeps the result and leaves the task available to continue', async () => {
  const f = await fixture(async request => response(request, [proposal('finish_task', {
    outcome: 'blocked', summary: 'The Ada source checkout is unavailable. No color changed.', files: [], evidence: [],
  })]));
  try {
    const command = start('Change Ada chat color'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'failed');
    const task = (await f.persistence.work('task', command.taskId))!;
    assert.match((task.continuation as { result: { summary: string } }).result.summary, /No color changed/);
    assert.equal(task.intent, 'run');
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('browser owner handoff waits without model polling and only resumes with current owner intent', { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => { response.setHeader('Content-Type', 'text/html'); response.end('<title>Owner fixture</title><p>Ready</p>'); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No fixture port');
  let calls = 0, observed: string | undefined;
  const browsers = new BrowserTools(async () => chromium.launch({ channel: 'msedge', headless: true }));
  const f = await fixture(async request => {
    calls++;
    if (calls > 6) throw new Error(`Unexpected continuation: ${JSON.stringify(lastTool(request))}`);
    const prior = lastTool(request);
    if (prior?.result?.scope === 'main-frame') observed = prior.operationId;
    const offer = (JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer } }).knowledge.knowledgeOffer;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id,
      selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Inspect the resumed page evidence.' })), exclusions: [],
      reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'applicable', reason: 'The browser observation belongs to this task.' })), gaps: [] })]);
    if (calls === 1) return response(request, [proposal('browser_handoff', { url: `http://127.0.0.1:${address.port}`, reason: 'Complete the fixture interaction.' })]);
    if (calls === 2) return response(request, [proposal('browser_observe', { offset: 0 })]);
    return response(request, [proposal('finish_task', { summary: 'Verified the continued page.', files: [], evidence: [observed!] })]);
  }, undefined, undefined, browsers);
  try {
    const command = start('Wait for the owner before inspecting the browser'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    const waiting = (await f.persistence.work('task', command.taskId))!;
    assert.ok((waiting.continuation as { browserOwner?: string }).browserOwner);
    await f.work.showBrowser(command.taskId); await f.work.refresh();
    await new Promise(resolve => setTimeout(resolve, 150)); assert.equal(calls, 1);
    await f.work.command({ kind: 'resume', commandId: randomUUID(), taskId: command.taskId, revision: waiting.revision });
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed').catch(async error => {
      const task = await f.persistence.work('task', command.taskId);
      throw new Error(`${String(error)}; calls=${calls}; status=${task?.status}; reason=${task?.waitReason}`);
    });
    assert.equal(calls, 3, 'The task consumes its own browser observation without an unrelated knowledge review.'); assert.deepEqual(f.faults, []);
    await assert.rejects(f.work.showBrowser(command.taskId), /not waiting/);
  } finally { await f.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('Stop closes a browser held for owner interaction without another model call', { timeout: 30000 }, async () => {
  const server = createServer((_request, response) => response.end('Owner interaction'));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('No fixture port');
  const launched: Awaited<ReturnType<typeof chromium.launch>>[] = [];
  const browsers = new BrowserTools(async () => {
    const browser = await chromium.launch({ channel: 'msedge', headless: true }); launched.push(browser); return browser;
  });
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    return response(request, [proposal('browser_handoff', { url: `http://127.0.0.1:${address.port}`, reason: 'Sign in.' })]);
  }, undefined, undefined, browsers);
  try {
    const command = start('Wait for sign-in'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    const waiting = (await f.persistence.work('task', command.taskId))!;
    await f.work.command({ kind: 'stop', commandId: randomUUID(), taskId: command.taskId, revision: waiting.revision });
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'stopped');
    assert.equal(launched.length, 1); assert.equal(launched[0]!.isConnected(), false);
    await f.work.refresh(); assert.equal(calls, 1);
    await assert.rejects(f.work.showBrowser(command.taskId), /not waiting/);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test('runtime suspension finishes an admitted step, retains new work and honors Stop before resuming scheduling', async () => {
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; }), started = new Promise<void>(resolve => { entered = resolve; });
  let calls = 0, aborted = false;
  const f = await fixture(async (request, signal) => {
    calls++; entered(); await gate; aborted ||= Boolean(signal?.aborted);
    return response(request, [proposal('finish_task', { summary: 'Observed fixture result.', files: [], evidence: [] })]);
  });
  try {
    const first = start('Finish the current model step'); await f.work.command(first); await started;
    const suspended = f.work.suspend();
    const later = start('Wait through the runtime switch'); await f.work.command(later);
    release(); await suspended;
    assert.equal(calls, 1); assert.equal(aborted, false);
    const saved = (await f.persistence.work('task', first.taskId))!;
    assert.equal((saved.continuation as { stage: string }).stage, 'tools');
    await f.work.command({ kind: 'stop', commandId: randomUUID(), taskId: first.taskId, revision: saved.revision });
    f.work.resumeScheduling();
    await until(async () => (await f.persistence.work('task', later.taskId))?.status === 'completed');
    assert.equal((await f.persistence.work('task', first.taskId))?.intent, 'stop');
    assert.equal((await f.persistence.work('attempts', first.taskId)).some(attempt => attempt.adapter === 'finish_task'), false);
    assert.equal(calls, 2); assert.deepEqual(f.faults, []);
  } finally { release(); await f.close(); }
});

test('runtime suspension yields a retry backoff without pausing the task or retrying early', async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    if (calls === 1) return { id: request.id, model: request.model, startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), status: 'failed',
      text: '', usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' }, failure: { code: 'connection_lost', retryable: true } };
    return response(request, [proposal('finish_task', { summary: 'Retry recovered.', evidence: [], files: [] })]);
  }, () => 2000);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const command = start('Keep working after maintenance.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('attempts', command.taskId)).some(attempt => attempt.retryAt));
    const first = (await f.persistence.work('attempts', command.taskId)).find(attempt => attempt.retryAt)!;
    await Promise.race([f.work.suspend(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Retry backoff blocked runtime maintenance.')), 500); })]);
    clearTimeout(timer);
    const saved = (await f.persistence.work('task', command.taskId))!;
    assert.equal(saved.intent, 'run'); assert.equal(saved.status, 'ready'); assert.equal(calls, 1);
    assert.equal((await f.persistence.work('attempt', first.id))!.retryAt, first.retryAt);
    f.work.resumeScheduling();
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.ok(Date.now() >= Date.parse(first.retryAt!)); assert.equal(calls, 2); assert.deepEqual(f.faults, []);
  } finally { clearTimeout(timer); await f.close(); }
});

test('owner steering keeps checked observations available to the next model turn', async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    if (calls === 1) return response(request, [proposal('read_file', { path: 'checked.txt' })]);
    if (calls === 2) return response(request, [proposal('ask_owner', { question: 'Which layout?', mode: 'text' })]);
    assert.equal(request.messages[1]!.content, 'Also improve speed.');
    const observed = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(String(message.content)))
      .find(value => value.result?.text === 'The earlier observation was checked.');
    assert.ok(observed, 'Steering must not require repeating the completed read.');
    assert.ok(request.messages.some(message => String(message.content).includes('ownerSteering')));
    return response(request, [proposal('finish_task', { summary: 'Used the retained check for the updated goal.', evidence: [observed.operationId], files: [] })]);
  });
  try {
    const command = start('Improve the layout.');
    await mkdir(join(f.directory, 'workspaces', command.taskId), { recursive: true });
    await writeFile(join(f.directory, 'workspaces', command.taskId, 'checked.txt'), 'The earlier observation was checked.');
    await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    const task = (await f.persistence.work('task', command.taskId))!;
    await f.work.command({ kind: 'steer', commandId: randomUUID(), taskId: task.id, revision: task.revision, goal: 'Also improve speed.' });
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(calls, 3); assert.equal((await f.persistence.work('attempts', task.id)).filter(attempt => attempt.adapter === 'read_file').length, 1);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a task creates a verified checkpoint through admission and cites its committed operation', async () => {
  const f = await fixture(async request => {
    const previous = lastTool(request);
    if (!previous) return response(request, [proposal('create_checkpoint', {})]);
    assert.equal(previous.outcome, 'succeeded'); assert.equal(previous.result.verified, true);
    return response(request, [proposal('finish_task', { summary: 'Created a verified checkpoint.', files: [], evidence: [previous.operationId] })]);
  });
  try {
    const command = start('Create a checkpoint'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    const attempts = await f.persistence.work('attempts', command.taskId);
    const checkpoint = attempts.find(attempt => attempt.adapter === 'create_checkpoint')!;
    assert.equal(checkpoint.outcome, 'succeeded'); assert.ok(checkpoint.sentAt);
    const recovered = await new LocalTools(f.directory).recoverCheckpoint(f.persistence, checkpoint.id);
    assert.equal(recovered.outcome, 'succeeded'); assert.deepEqual(recovered.value, checkpoint.result);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a task registers a checked capability and uses it before completing the original request', { timeout: 15000 }, async () => {
  const manifest = { format: 1, id: 'fixture-double', version: '1', name: 'Double', purpose: 'Double a number.', entry: 'double.mjs', files: ['double.mjs'], initialState: null, stateSchema: { type: 'null' },
    actions: [{ name: 'double', description: 'Double input.', input: { type: 'number' }, output: { type: 'number' } }],
    checks: [{ name: 'Known example', action: 'double', input: 4, state: null, expected: { state: null, result: 8, events: [] } }] };
  const source = `let text='';for await(const c of process.stdin)text+=c;console.log(JSON.stringify({state:null,result:JSON.parse(text).input*2,events:[]}));`;
  const f = await fixture(async request => {
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id,
      selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Inspect the verified capability.' })), exclusions: [],
      reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'applicable', reason: 'Review the recorded capability checks.' })), gaps: [] })]);
    const outputs = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content as string));
    assert.ok(outputs.every(value => !value.outcome || value.outcome === 'succeeded'), JSON.stringify(outputs));
    if (!outputs.some(value => value.result?.path === 'double.mjs')) return response(request, [proposal('write_file', { path: 'double.mjs', text: source, expectedHash: null })]);
    if (!outputs.some(value => value.result?.path === 'manifest.json')) return response(request, [proposal('write_file', { path: 'manifest.json', text: JSON.stringify(manifest), expectedHash: null })]);
    const registration = outputs.find(value => value.result?.release);
    if (!registration) return response(request, [proposal('register_toolkit', { manifestPath: 'manifest.json', expectedRevision: null })]);
    const acted = outputs.find(value => value.result?.application === manifest.id && value.result?.result === 42);
    if (!acted) return response(request, [proposal('toolkit_action', { application: manifest.id, releaseId: registration.result.state.releaseId, expectedRevision: registration.result.state.revision, action: 'double', input: 21 })]);
    return response(request, [proposal('finish_task', { summary: 'The verified program doubled 21 to 42.', files: [], evidence: [registration.operationId, acted.operationId] })]);
  });
  try {
    const command = start('Build a reusable doubling capability and use it to double 21.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed', 12000);
    assert.deepEqual(f.faults, []);
    const attempts = await f.persistence.work('attempts', command.taskId);
    assert.equal(attempts.filter(attempt => attempt.adapter === 'toolkit_action').length, 1);
    assert.equal((await f.persistence.toolkit('state', manifest.id))?.revision, 2);
  } finally { await f.close(); }
});

test('model context limits create a durable handoff and earlier evidence can be read before completion', async () => {
  let phase = 0, operationId = '';
  const f = await fixture(async request => {
    assert.equal(request.messages[1]?.content, 'Keep the original owner goal.');
    if (phase++ === 0) return response(request, [proposal('read_file', { path: 'evidence.txt' })]);
    if (phase === 2) {
      assert.deepEqual(request.tools?.map(tool => tool.function.name), ['compact_task_context'], 'Context pressure offers only the handoff tool until the working history is reduced.');
      const previous = lastTool(request)!; operationId = previous.operationId;
      assert.equal(previous.resultOmitted, true);
      assert.deepEqual(previous.retrieval, { tool: 'read_task_history', operationId, offset: 0 });
      return response(request, [proposal('compact_task_context', { note: 'The original file was read. Reopen its recorded evidence before reporting.', nextSteps: ['Read the retained operation.'], references: [operationId] })]);
    }
    if (phase === 3) {
      assert.ok(request.messages.some(message => String(message.content).includes('workingContext')));
      assert.ok(!JSON.stringify(request.messages).includes('Decisive retained evidence.'));
      assert.ok(request.tools?.some(tool => tool.function.name === 'read_task_history'));
      assert.ok(request.tools?.some(tool => tool.function.name === 'read_file'), 'Normal task tools return after the pressure handoff.');
      return response(request, [proposal('read_task_history', { operationId })]);
    }
    const message = request.messages.filter(message => message.role === 'tool').at(-1)!;
    const evidence = JSON.parse(message.content as string);
    assert.equal(evidence.kind, 'evidence'); assert.equal(evidence.operationId, operationId);
    assert.ok(evidence.content.includes('Decisive retained evidence.'));
    return response(request, [proposal('finish_task', { summary: 'Read and recovered the original observation.', files: [], evidence: [operationId] })]);
  }, () => 5, 1000000, undefined, { contextLength: 65536, maxOutputTokens: 1024 });
  try {
    const command = start('Keep the original owner goal.');
    await mkdir(join(f.directory, 'workspaces', command.taskId), { recursive: true });
    await writeFile(join(f.directory, 'workspaces', command.taskId, 'evidence.txt'), 'Decisive retained evidence.' + 'x'.repeat(200000));
    await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(phase, 4); assert.deepEqual(f.faults, []);
    assert.equal((await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'read_file').length, 1);
  } finally { await f.close(); }
});

test('selected skill instructions survive a real task context handoff without rereading the skill', async () => {
  let phase = 0, operationId = '';
  const text = 'Keep related reads together and verify the actual output.\n'.repeat(80), id = 'a'.repeat(64);
  const f = await fixture(async request => {
    if (phase++ === 0) return response(request, [proposal('read_skill', { id, project: null, path: 'SKILL.md', offset: 0, length: 20000 })]);
    const guidance = request.messages.map(message => { try { return JSON.parse(String(message.content)).selectedSkillGuidance; } catch { return undefined; } }).find(Boolean);
    assert.equal(guidance?.[0]?.name, 'fixture-guidance');
    assert.equal(guidance[0].ranges.map((range: { text: string }) => range.text).join(''), text);
    assert.equal(guidance[0].complete, true);
    if (phase === 2) {
      operationId = lastTool(request)!.operationId;
      return response(request, [proposal('compact_task_context', { note: 'The selected guidance is loaded. Finish after checking it remains available.', nextSteps: ['Verify retained guidance.'], references: [operationId] })]);
    }
    assert.ok(request.messages.some(message => String(message.content).includes('workingContext')));
    return response(request, [proposal('finish_task', { summary: 'Retained the selected instructions across the handoff.', files: [], evidence: [operationId] })]);
  });
  const execute = f.tools.execute.bind(f.tools);
  f.tools.execute = async (...args) => args[2] === 'read_skill' ? { outcome: 'succeeded', released: true, value: {
    id, name: 'fixture-guidance', path: 'SKILL.md', text, hash: createHash('sha256').update(text).digest('hex'), fileVersion: 'b'.repeat(64),
    bytes: Buffer.byteLength(text), offset: 0, nextOffset: Buffer.byteLength(text), complete: true,
  } } : execute(...args);
  try {
    const command = start('Read the selected skill, retain it through a handoff, then finish.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(phase, 3); assert.deepEqual(f.faults, []);
    assert.equal((await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'read_skill').length, 1);
  } finally { await f.close(); }
});

test('Muse advertised output capacity preserves native task tools after an ordinary evidence read', async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    assert.ok(request.tools?.some(tool => tool.function.name === 'read_file'), 'Normal native tools must remain offered.');
    if (calls === 1) return response(request, [proposal('read_file', { path: 'evidence.txt' })]);
    const receipt = lastTool(request)!;
    return response(request, [proposal('finish_task', { summary: 'Read the original evidence.', files: [], evidence: [receipt.operationId] })]);
  }, () => 5, 1048576, undefined, { contextLength: 1048576, maxOutputTokens: 943718 });
  try {
    const command = { ...start('Read the retained evidence.'), model: 'meta/muse-spark-1.3-contributor' };
    await mkdir(join(f.directory, 'workspaces', command.taskId), { recursive: true });
    await writeFile(join(f.directory, 'workspaces', command.taskId, 'evidence.txt'), 'Original evidence. '.repeat(10000));
    await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    const attempts = await f.persistence.work('attempts', command.taskId);
    assert.equal(calls, 2); assert.equal(attempts.filter(attempt => attempt.adapter === 'compact_task_context').length, 0);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('parent delegates, waits without model polling, and integrates a verified child artifact', { timeout: 15000 }, async () => {
  let releaseChild!: () => void, childId = '', parentCalls = 0;
  const gate = new Promise<void>(resolve => { releaseChild = resolve; });
  const f = await fixture(async request => {
    const parent = request.messages[1]?.content === 'Assemble report';
    if (parent) parentCalls++;
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id,
      selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Review observed child work.' })), exclusions: [],
      reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'applicable', reason: 'Observed results of this delegated work.' })), gaps: [],
    })]);
    const outputs = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content as string));
    if (!parent) {
      await gate;
      const previous = lastTool(request);
      if (!previous) return response(request, [proposal('write_file', { path: 'child.txt', text: 'Checked child result.', expectedHash: null })]);
      if (!previous.result.text) return response(request, [proposal('read_file', { path: 'child.txt' })]);
      return response(request, [proposal('finish_task', { summary: 'Checked the child result.', files: [{ path: 'child.txt', hash: previous.result.hash, bytes: previous.result.bytes }], evidence: [previous.operationId] })]);
    }
    const delegated = outputs.find(value => value.result?.taskId);
    if (!delegated) return response(request, [proposal('delegate_task', { goal: 'Produce child artifact' })]);
    childId = delegated.result.taskId;
    const joined = outputs.find(value => value.result?.children);
    if (!joined) return response(request, [proposal('await_child_tasks', {})]);
    const artifact = joined.result.children[0].result.files[0];
    const read = outputs.find(value => value.result?.path === 'child.txt' && value.result?.text);
    if (!read) return response(request, [proposal('read_child_file', { taskId: childId, path: artifact.path, hash: artifact.hash })]);
    const written = outputs.find(value => value.result?.path === 'report.txt');
    if (!written) return response(request, [proposal('write_file', { path: 'report.txt', text: read.result.text, expectedHash: null })]);
    const verified = outputs.find(value => value.result?.path === 'report.txt' && value.result?.text);
    if (!verified) return response(request, [proposal('read_file', { path: 'report.txt' })]);
    return response(request, [proposal('finish_task', { summary: 'Integrated and verified the child result.', files: [{ path: 'report.txt', hash: verified.result.hash, bytes: verified.result.bytes }], evidence: [verified.operationId] })]);
  });
  try {
    const command = start('Assemble report'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.waitReason === 'Waiting for child results.');
    const waitingCalls = parentCalls;
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(parentCalls, waitingCalls, 'Waiting does not spend additional model calls.');
    releaseChild();
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(await readFile(join(f.directory, 'workspaces', command.taskId, 'report.txt'), 'utf8'), 'Checked child result.');
    assert.equal((await f.persistence.work('task', childId))?.status, 'completed');
    assert.equal((await f.persistence.work('task', childId))?.parentId, command.taskId);
    assert.equal((await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'delegate_task').length, 1);
    assert.deepEqual(f.faults, []);
  } finally { releaseChild(); await f.close(); }
});

test('a blocked child wakes its waiting parent without claiming successful completion', async () => {
  let releaseChild!: () => void;
  const gate = new Promise<void>(resolve => { releaseChild = resolve; });
  let observedAttention = false;
  const f = await fixture(async request => {
    if (request.messages[1]?.content !== 'Parent waits') { await gate; return waitingResponse(request); }
    const outputs = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content as string));
    if (!outputs.length) return response(request, [proposal('delegate_task', { goal: 'Blocked child' })]);
    const children = outputs.find(value => value.result?.children)?.result.children;
    if (!children) return response(request, [proposal('await_child_tasks', {})]);
    observedAttention = children[0].needsAttention && children[0].status === 'waiting';
    return waitingResponse(request);
  });
  try {
    const command = start('Parent waits'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.waitReason === 'Waiting for child results.');
    releaseChild();
    await until(async () => observedAttention);
    assert.notEqual((await f.persistence.work('task', command.taskId))?.status, 'completed');
    assert.deepEqual(f.faults, []);
  } finally { releaseChild(); await f.close(); }
});

test('native discovery loads exact current schemas on the next turn without exposing unrelated families', { timeout: 15000 }, async () => {
  let phase = 0;
  const f = await fixture(async request => {
    const offered = request.tools!.map(tool => tool.function.name);
    if (phase++ === 0) {
      assert.ok(offered.includes('discover_tools')); assert.ok(!offered.includes('browser_open'));
      const arguments_ = { names: ['browser_open', 'browser_observe'] };
      const schema = request.tools!.find(tool => tool.function.name === 'discover_tools')!;
      assert.equal(new Ajv({ strict: false }).compile(schema.function.parameters)(arguments_), true);
      return response(request, [proposal('discover_tools', arguments_)]);
    }
    assert.ok(offered.includes('browser_open') && offered.includes('browser_observe'));
    assert.ok(!offered.includes('browser_upload') && !offered.includes('prepare_self_change'));
    const receipt = lastTool(request)!;
    assert.deepEqual(receipt.result.loaded, ['browser_observe', 'browser_open']);
    return response(request, [proposal('finish_task', { summary: 'Discovered the needed schemas.', files: [], evidence: [receipt.operationId] })]);
  });
  try {
    const command = start('Discover tools without executing a browser.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.deepEqual(await f.persistence.work('discoveredTools', command.taskId), ['browser_observe', 'browser_open']);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('task pipeline writes an actual artifact, reads it, and finishes with observed evidence', { timeout: 15000 }, async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    assert.ok(request.tools?.some(tool => tool.function.name === 'discover_tools'));
    assert.ok(!request.tools?.some(tool => tool.function.name === 'prepare_self_change'));
    assert.ok(!request.tools?.some(tool => tool.function.name === 'register_toolkit'));
    const previous = lastTool(request);
    if (!previous) return response(request, [proposal('write_file', { path: 'report.txt', text: 'Verified report\n', expectedHash: null })]);
    if (previous.result.text === undefined) return response(request, [proposal('read_file', { path: 'report.txt' })]);
    return response(request, [proposal('finish_task', { summary: 'Created and read back the report.', files: [{ path: 'report.txt', hash: previous.result.hash, bytes: previous.result.bytes }], evidence: [previous.operationId] })]);
  });
  try {
    const command = start('Write and verify a report'); await f.work.command(command);
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'completed');
    assert.equal(await readFile(join(f.directory, 'workspaces', command.taskId, 'report.txt'), 'utf8'), 'Verified report\n');
    assert.equal(calls, 3); assert.deepEqual(f.faults, []);
    const attempts = await f.persistence.work('attempts', command.taskId);
    assert.equal(attempts.length, 6); assert.ok(attempts.every(attempt => attempt.outcome === 'succeeded' && attempt.released));
    assert.equal((await f.work.snapshot()).tasks[0]?.intent, 'run');
  } finally { await f.close(); }
});

test('a correction after inference replaces the proposed artifact before any write is dispatched', { timeout: 15000 }, async () => {
  let injected = false, selections = 0;
  const f = await fixture(async request => {
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer; activation?: { records: { content: { text?: string } }[] } } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) {
      selections++;
      return response(request, [proposal('select_knowledge', {
        offerId: offer.id,
        selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Read the owner report requirement and its correction.' })),
        exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'The owner corrected the report color.' })), gaps: [],
      })]);
    }
    const previous = lastTool(request);
    if (previous?.operationId && previous.result.text !== undefined) return response(request, [proposal('finish_task', { summary: 'Wrote the corrected report.', files: [{ path: 'report.txt', hash: previous.result.hash, bytes: previous.result.bytes }], evidence: [previous.operationId] })]);
    if (previous?.operationId && previous.result.hash) return response(request, [proposal('read_file', { path: 'report.txt' })]);
    const green = block.knowledge.activation?.records.some(record => record.content.text?.includes('green'));
    if (!injected) {
      injected = true;
      await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Correction: use green in the report.' } });
    }
    return response(request, [proposal('write_file', { path: 'report.txt', text: green ? 'green' : 'red', expectedHash: null })]);
  });
  try {
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Use red in the report.' } });
    const command = start('Write the report.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(await readFile(join(f.directory, 'workspaces', command.taskId, 'report.txt'), 'utf8'), 'green');
    assert.equal(selections, 2); assert.deepEqual(f.faults, []);
    const writes = (await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'write_file');
    assert.equal(writes.length, 1); assert.equal((writes[0]!.request as { text: string }).text, 'green');
  } finally { await f.close(); }
});

test('transient model failures keep retrying with separate recorded attempts', { timeout: 15000 }, async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++;
    if (calls <= 4) return { ...response(request, []), status: 'failed', failure: { code: 'provider_error', retryable: true, retryAfterMs: 1 }, error: 'Fixture 503', continuation: undefined };
    return response(request, [proposal('finish_task', { summary: 'Recovered.', evidence: [], files: [] })]);
  });
  try {
    const command = start('Retry fixture'); await f.work.command(command);
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'completed');
    assert.equal(calls, 5); assert.deepEqual(f.faults, []);
    const attempts = await f.persistence.work('attempts', command.taskId);
    const modelAttempts = attempts.filter(attempt => attempt.adapter === 'model');
    assert.deepEqual(modelAttempts.map(attempt => attempt.number), [1, 2, 3, 4, 5]);
    assert.equal(new Set(modelAttempts.map(attempt => attempt.operationId)).size, 1);
    assert.equal(new Set(modelAttempts.map(attempt => attempt.id)).size, 5);
  } finally { await f.close(); }
});

test('task rate-limit Retry-After survives coordinator restart without changing route or requiring a manual retry', async () => {
  let calls = 0, resumedAt = 0;
  const f = await fixture(async request => { calls++; return { ...response(request, []), status: 'failed', error: 'Limited.',
    failure: { code: 'rate_limited', retryable: false, retryAfterMs: 650 }, continuation: undefined }; });
  let restored: WorkCoordinator | undefined;
  try {
    const command = start('Continue when the selected provider is available.'); await f.work.command(command);
    await until(async () => Boolean((await f.persistence.work('attempts', command.taskId))[0]?.retryAt));
    const retryAt = (await f.persistence.work('attempts', command.taskId))[0]!.retryAt!;
    await f.work.close();
    const models = { invoke: async (raw: unknown) => { const request = raw as Invocation; calls++; resumedAt = Date.now(); assert.equal(request.model, 'fixture'); return response(request, [proposal('finish_task', { summary: 'Recovered.', evidence: [], files: [] })]); },
      attempt: async () => undefined, cancel() {} };
    restored = new WorkCoordinator(f.persistence, models, new LocalTools(f.directory, new WindowsProcess(resolve('dist/server/AdaJob.exe'))), 4, () => 5);
    restored.on('fault', error => f.faults.push(error));
    await restored.initialize();
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(calls, 2); assert.ok(resumedAt >= Date.parse(retryAt));
    const attempts = (await f.persistence.work('attempts', command.taskId)).filter(item => item.adapter === 'model');
    assert.deepEqual(attempts.map(item => item.outcome), ['failed', 'succeeded']);
    assert.notEqual(attempts[0]!.operationId, attempts[1]!.operationId);
    assert.notEqual(attempts[0]!.generation, attempts[1]!.generation);
    assert.equal(attempts[0]!.retryAt, retryAt); assert.deepEqual(f.faults, []);
  } finally { await restored?.close(); await f.close(); }
});

test('semantic task corrections are immediate and reset transport backoff', async () => {
  let calls = 0;
  const backoffNumbers: number[] = [];
  const f = await fixture(async request => {
    calls++;
    if (calls === 1 || calls === 3) return { ...response(request, []), status: 'failed', failure: { code: 'connection_lost', retryable: true }, continuation: undefined };
    return response(request, calls === 2 ? [] : [proposal('finish_task', { summary: 'Recovered.', evidence: [], files: [] })]);
  }, number => { backoffNumbers.push(number); return 0; });
  try {
    const command = start('Repair without artificial correction delays.'); await f.work.command(command);
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'completed');
    assert.equal(calls, 4); assert.deepEqual(backoffNumbers, [1, 1]);
    const semantic = (await f.persistence.work('attempts', command.taskId)).find(attempt => (attempt.result as ModelAttempt | null)?.status === 'complete' && attempt.outcome === 'failed');
    assert.ok(semantic?.retryAt);
    assert.ok(Date.parse(semantic.retryAt) <= Date.parse(semantic.endedAt!) + 10);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a task repairs empty model output within its correction budget', { timeout: 15000 }, async () => {
  let calls = 0;
  const requests: Invocation[] = [];
  const f = await fixture(async request => {
    requests.push(request);
    calls++;
    return response(request, calls <= 2 ? [] : [proposal('finish_task', { summary: 'Recovered from empty output.', evidence: [], files: [] })]);
  });
  try {
    const command = start('Finish after a valid proposal.'); await f.work.command(command);
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'completed');
    assert.equal(calls, 3);
    assert.ok(requests.every(request => request.toolChoice === 'required'));
    assert.notDeepEqual(requests[0]!.messages, requests[1]!.messages, 'A rejected output must receive correction guidance');
    assert.equal(requests[1]!.messages.length, requests[2]!.messages.length, 'Repeated corrections must not grow context');
    assert.deepEqual(f.faults, []);
    const attempts = (await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'model');
    assert.deepEqual(attempts.map(attempt => attempt.outcome), ['failed', 'failed', 'succeeded']);
  } finally { await f.close(); }
});

test('persistent invalid task tools stop correction calls with retained progress', async () => {
  let calls = 0;
  const f = await fixture(async request => { calls++; return { ...response(request, []), status: 'failed',
    failure: { code: 'invalid_tool', retryable: false, toolFailure: { kind: 'unknown_tool', tool: 'invented', issues: [] } } }; });
  try {
    const command = start('Keep the correction cost bounded.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    assert.equal(calls, 4);
    assert.match((await f.persistence.work('task', command.taskId))!.waitReason!, /3 correction calls/);
    assert.ok((await f.persistence.work('attempts', command.taskId)).every(attempt => attempt.adapter === 'model'));
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

for (const limits of [{ contextLength: 65536, maxOutputTokens: 2048 }, {}]) test(`task input-limit recovery compacts and delivers exact history pages with ${'contextLength' in limits ? 'known' : 'unknown'} capacity`, async () => {
  let calls = 0, operationId = '', compacted = false, recovered = '', nextOffset = 0, hash = '';
  const f = await fixture(async request => {
    if (calls++ === 0) return response(request, [proposal('read_file', { path: 'evidence.txt' })]);
    if (!compacted) {
      const receipt = lastTool(request)!; operationId = receipt.operationId;
      assert.equal(receipt.resultOmitted, undefined, 'A fresh bounded read remains usable during recovery.');
      assert.ok(String(receipt.result.text).startsWith('Original retained evidence.'));
      if (request.tools?.length === 1 && request.tools[0]!.function.name === 'compact_task_context') {
        compacted = true;
        return response(request, [proposal('compact_task_context', { note: 'Read the original file once. Recover its exact observation before completion.', nextSteps: ['Page the retained observation.'], references: [operationId] })]);
      }
      return { ...response(request, []), status: 'failed', failure: { code: 'input_limit', retryable: false }, continuation: undefined };
    }
    const message = request.messages.filter(message => message.role === 'tool').at(-1);
    if (message) {
      const page = JSON.parse(message.content as string);
      assert.equal(page.kind, 'evidence'); assert.equal(page.operationId, operationId);
      assert.equal(page.offset, nextOffset); assert.equal(typeof page.content, 'string');
      if (hash) assert.equal(page.hash, hash);
      hash = page.hash; recovered += page.content;
      if (page.nextOffset === null) {
        const observation = JSON.parse(recovered);
        assert.equal(observation.result.text, 'Original retained evidence.' + 'x'.repeat(20000));
        return response(request, [proposal('finish_task', { summary: 'Recovered the complete original observation.', files: [], evidence: [operationId] })]);
      }
      nextOffset = page.nextOffset;
    }
    return response(request, [proposal('read_task_history', { operationId, offset: nextOffset, ...(hash ? { hash } : {}) })]);
  }, () => 5, undefined, undefined, limits);
  try {
    const command = start('Read the evidence once.');
    await mkdir(join(f.directory, 'workspaces', command.taskId), { recursive: true });
    await writeFile(join(f.directory, 'workspaces', command.taskId, 'evidence.txt'), 'Original retained evidence.' + 'x'.repeat(20000));
    await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.ok(compacted); assert.ok(calls <= 9, 'Recovery must finish without repeated evidence effects or an omission loop.');
    assert.equal((await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'read_file').length, 1);
    const evidence = await f.persistence.work('history', command.taskId, { operationId });
    assert.equal(evidence.kind, 'evidence');
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a rejected context handoff stops once without retrying the same recovery request', async () => {
  let calls = 0, handoffs = 0;
  const f = await fixture(async request => {
    if (calls++ === 0) return response(request, [proposal('read_file', { path: 'evidence.txt' })]);
    if (request.tools?.length === 1 && request.tools[0]!.function.name === 'compact_task_context') handoffs++;
    return { ...response(request, []), status: 'failed', error: 'Provider rejected even the handoff input.',
      failure: { code: 'input_limit', retryable: false }, continuation: undefined };
  }, () => 5, undefined, undefined, { contextLength: 65536 });
  try {
    const command = start('Inspect the original evidence.');
    await mkdir(join(f.directory, 'workspaces', command.taskId), { recursive: true });
    await writeFile(join(f.directory, 'workspaces', command.taskId, 'evidence.txt'), 'Exact bounded result. '.repeat(500));
    await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    assert.equal(handoffs, 1); assert.ok(calls <= 5);
    assert.match((await f.persistence.work('task', command.taskId))!.waitReason!, /Provider rejected even the handoff/);
    assert.equal((await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'read_file').length, 1);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('mandatory task context too large for a model stops before dispatch with an actionable reason', async () => {
  let calls = 0;
  const f = await fixture(async request => { calls++; return response(request, []); }, () => 5, undefined, undefined, { contextLength: 512, maxOutputTokens: 128 });
  try {
    const command = start('Keep this goal exact.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    assert.equal(calls, 0);
    assert.match((await f.persistence.work('task', command.taskId))!.waitReason!, /Load a larger context/);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('task schema failures supply bounded correction feedback across provider routes', async () => {
  const requests: Invocation[] = [];
  const diagnostic = { kind: 'schema' as const, tool: 'read_file', issues: [{ path: '/path', schema: '#/properties/path/type', keyword: 'type', message: 'must be string' }] };
  const f = await fixture(async request => {
    requests.push(request);
    return requests.length <= 2 ? { ...response(request, []), status: 'failed', failure: { code: 'invalid_tool', retryable: false, toolFailure: diagnostic }, continuation: undefined }
      : response(request, [proposal('finish_task', { summary: 'Recovered.', evidence: [], files: [] })]);
  });
  try {
    const command = start('Correct invalid arguments automatically'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(requests.length, 3);
    const corrections = requests[1]!.messages.filter(message => typeof message.content === 'string' && message.content.includes('modelResponseFailure'));
    assert.equal(corrections.length, 1);
    assert.deepEqual(JSON.parse(corrections[0]!.content as string).modelResponseFailure.diagnostic, diagnostic);
    assert.equal(requests[1]!.messages.length, requests[2]!.messages.length);
    const attempts = await f.persistence.work('attempts', command.taskId);
    assert.equal(attempts.filter(attempt => attempt.adapter === 'model').length, 3);
    assert.ok(attempts.every(attempt => ['model', 'finish_task'].includes(attempt.adapter)), 'Rejected actions never execute');
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('task native correction retains each rejected batch and returns matching errors before recovery', async () => {
  const requests: Invocation[] = [];
  const f = await fixture(async request => {
    requests.push(request);
    const priorCalls = request.messages.filter(message => message.role === 'assistant').flatMap(message => message.tool_calls ?? []);
    assert.equal(priorCalls.length, (requests.length - 1) * 2);
    for (const call of priorCalls) {
      assert.equal(call.function.arguments, '{"path":17}');
      const receipt = request.messages.find(message => message.role === 'tool' && message.tool_call_id === call.id);
      assert.ok(receipt && typeof receipt.content === 'string');
      assert.equal(JSON.parse(receipt.content).error.code, 'invalid_tool');
    }
    if (requests.length > 2) return response(request, [proposal('finish_task', { summary: 'Recovered.', evidence: [], files: [] })]);
    return { ...response(request, []), status: 'failed', failure: { code: 'invalid_tool', retryable: false,
      toolFailure: { kind: 'schema', tool: 'read_file', issues: [] } }, continuation: { role: 'assistant', content: null,
        reasoning_details: [{ type: 'reasoning.encrypted', data: 'opaque' }],
        tool_calls: ['a', 'b'].map(id => ({ id: `${requests.length}-${id}`, type: 'function', function: { name: 'read_file', arguments: '{"path":17}' } })) } };
  });
  try {
    const command = start('Correct native calls without executing rejected actions'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(requests.length, 3);
    assert.ok((await f.persistence.work('attempts', command.taskId)).every(attempt => ['model', 'finish_task'].includes(attempt.adapter)));
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('stop during provider backoff prevents the next model attempt', { timeout: 15000 }, async () => {
  let calls = 0;
  const f = await fixture(async request => {
    calls++; return { ...response(request, []), status: 'failed', failure: { code: 'provider_error', retryable: true }, error: 'Fixture transient failure' };
  }, () => 10000);
  try {
    const command = start('Stop retry fixture'); await f.work.command(command);
    await until(async () => Boolean((await f.persistence.work('attempts', command.taskId))[0]?.retryAt));
    const task = (await f.work.snapshot()).tasks[0]!;
    await f.work.command({ commandId: randomUUID(), kind: 'stop', taskId: task.id, revision: task.revision });
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'stopped');
    assert.equal(calls, 1); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('unrelated work can finish while a parent model waits to retry', { timeout: 15000 }, async () => {
  let failures = 0;
  const f = await fixture(async request => {
    if (request.messages.some(message => message.role === 'user' && message.content === 'Previously waiting parent')) {
      failures++;
      return { ...response(request, []), status: 'failed', failure: { code: 'provider_error', retryable: true }, error: 'Fixture exhausted', continuation: undefined };
    }
    const offer = (JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer } }).knowledge.knowledgeOffer;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id, selections: [],
      exclusions: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, reason: 'Unrelated completed fixture task.' })),
      reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'irrelevant', reason: 'Unrelated fixture outcome.' })), gaps: [],
    })]);
    return response(request, [proposal('finish_task', { summary: 'Independent task finished.', evidence: [], files: [] })]);
  }, () => 10000);
  try {
    const parent = start('Previously waiting parent');
    await f.persistence.work('apply', parent);
    const claim = (await f.persistence.work('claim', []))!;
    await f.persistence.work('advance', claim, 'ready', { version: 1, step: randomUUID(), stage: 'model', messages: [], children: true }, null);
    // Start scheduling a continuation that has just been woken from a child wait.
    await f.work.command(start('First independent task'));
    await until(async () => Boolean((await f.persistence.work('attempts', parent.taskId))[0]?.retryAt));
    assert.equal(failures, 1);
    const unrelated = start('Second independent task'); await f.work.command(unrelated);
    await until(async () => (await f.persistence.work('task', unrelated.taskId))?.status === 'completed');
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(failures, 1);
    const current = (await f.persistence.work('task', parent.taskId))!;
    await f.work.command({ kind: 'stop', commandId: randomUUID(), taskId: parent.taskId, revision: current.revision });
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a yielded shell keeps native continuation usable across busy tools and rejects premature finish', { timeout: 20000 }, async () => {
  let phase = 0, sessionId = '', sawBusy = false, sawPrematureFinish = false;
  const f = await fixture(async request => {
    if (phase++ === 0) return response(request, [proposal('exec_command', { cmd: "$line = [Console]::ReadLine(); Write-Output $line", yield_time_ms: 0 }), proposal('read_file', { path: 'blocked.txt' })]);
    if (phase === 2) {
      const receipts = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content as string));
      sessionId = receipts.find(receipt => receipt.result?.session)?.result.session.id;
      sawBusy = receipts.some(receipt => receipt.code === 'shell_session_busy');
      assert.ok(sessionId); assert.ok(sawBusy);
      return response(request, [proposal('finish_task', { summary: 'Must not finish', files: [], evidence: [] })]);
    }
    if (phase === 3) {
      sawPrematureFinish = request.messages.some(message => message.role === 'tool' && String(message.content).includes('before finishing'));
      assert.ok(sawPrematureFinish);
      return response(request, [proposal('write_stdin', { session_id: sessionId, chars: 'verified input\n', yield_time_ms: 5000 })]);
    }
    const output = lastTool(request)!;
    assert.equal((output.result.session as { state: string }).state, 'exited');
    assert.match(output.result.stdout as string, /verified input/);
    return response(request, [proposal('finish_task', { summary: 'Command settled', files: [], evidence: [output.operationId] })]);
  });
  try {
    const command = start('Managed native shell fixture'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed', 15000);
    const launch = (await f.persistence.work('attempts', command.taskId)).find(attempt => attempt.adapter === 'exec_command')!;
    assert.equal(launch.released, true); assert.equal(launch.outcome, 'succeeded');
    assert.ok(sawBusy && sawPrematureFinish); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('Stop cancels a yielded shell between model turns and journals its terminal cleanup', { timeout: 15000 }, async () => {
  let phase = 0;
  const f = await fixture(async (request, signal) => {
    if (phase++ === 0) return response(request, [proposal('exec_command', { cmd: "while ($true) { Add-Content -LiteralPath 'writes.txt' -Value 'x'; Start-Sleep -Milliseconds 25 }", yield_time_ms: 0 })]);
    await new Promise<void>(resolve => { if (signal?.aborted) resolve(); else signal?.addEventListener('abort', () => resolve(), { once: true }); });
    return { ...response(request, []), status: 'interrupted' };
  });
  try {
    const command = start('Managed shell Stop fixture'); await f.work.command(command);
    const path = join(f.directory, 'workspaces', command.taskId, 'writes.txt');
    await until(async () => phase >= 2 && await access(path).then(() => true, () => false));
    const task = (await f.persistence.work('task', command.taskId))!;
    await f.work.command({ commandId: randomUUID(), kind: 'stop', taskId: task.id, revision: task.revision });
    await until(async () => (await f.persistence.work('task', task.id))?.status === 'stopped');
    const observed = await readFile(path, 'utf8'); await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(await readFile(path, 'utf8'), observed);
    const launch = (await f.persistence.work('attempts', task.id)).find(attempt => attempt.adapter === 'exec_command')!;
    assert.equal(launch.outcome, 'cancelled'); assert.equal(launch.released, true); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('stopping a task cancels its real shell before marking it stopped', { timeout: 15000 }, async () => {
  const f = await fixture(async request => response(request, [proposal('run_shell', { script: "while ($true) { Add-Content -LiteralPath 'writes.txt' -Value 'x'; Start-Sleep -Milliseconds 25 }" })]));
  try {
    const command = start('Shell stop fixture'); await f.work.command(command);
    const path = join(f.directory, 'workspaces', command.taskId, 'writes.txt');
    await until(() => access(path).then(() => true, () => false));
    const task = (await f.work.snapshot()).tasks[0]!;
    await f.work.command({ commandId: randomUUID(), kind: 'stop', taskId: task.id, revision: task.revision });
    await until(async () => (await f.work.snapshot()).tasks[0]?.status === 'stopped');
    const observed = await readFile(path, 'utf8');
    await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(await readFile(path, 'utf8'), observed);
    const shell = (await f.persistence.work('attempts', task.id)).find(attempt => attempt.adapter === 'run_shell');
    assert.equal(shell?.outcome, 'cancelled'); assert.equal(shell?.released, true); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('an old acknowledged pause cannot cancel a newer explicit resume', { timeout: 15000 }, async () => {
  let cancellations = 0, calls = 0;
  const f = await fixture(async (request, signal) => {
    calls++;
    await new Promise<void>(resolve => { if (signal?.aborted) resolve(); else signal?.addEventListener('abort', () => resolve(), { once: true }); });
    cancellations++; return { ...response(request, []), status: 'interrupted', error: 'Stopped fixture' };
  });
  try {
    const command = start('Pause and resume'); await f.work.command(command);
    await until(async () => calls === 1);
    let task = (await f.work.snapshot()).tasks[0]!;
    const pause: TaskCommand = { kind: 'pause', commandId: randomUUID(), taskId: task.id, revision: task.revision };
    await f.work.command(pause);
    await until(async () => cancellations === 1 && (await f.work.snapshot()).tasks[0]?.status === 'waiting');
    task = (await f.work.snapshot()).tasks[0]!;
    await f.work.command({ kind: 'resume', commandId: randomUUID(), taskId: task.id, revision: task.revision });
    await until(async () => calls === 2);
    await f.work.command(pause);
    await new Promise(resolve => setTimeout(resolve, 75));
    assert.equal(cancellations, 1);
    assert.equal((await f.work.snapshot()).tasks[0]?.intent, 'run');
  } finally { await f.close(); }
});

test('mixed context batches answer every proposal and execute none, regardless of order', async () => {
  for (const contextFirst of [true, false]) {
    let calls = 0;
    const inspect = proposal('inspect_knowledge', { recordId: 'missing' });
    const write = proposal('write_file', { path: 'unwanted.txt', text: 'bad', expectedHash: null });
    const f = await fixture(async request => {
      if (++calls === 1) return response(request, contextFirst ? [inspect, write] : [write, inspect]);
      const results = request.messages.filter(message => message.role === 'tool');
      assert.deepEqual(new Set(results.map(message => message.tool_call_id)), new Set([inspect.id, write.id]));
      assert.ok(results.every(message => String(message.content).includes('entire batch was rejected')));
      return waitingResponse(request);
    });
    try {
      const command = start('Mixed batch'); await f.work.command(command);
      await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
      assert.equal(calls, 2); assert.deepEqual(f.faults, []);
      assert.ok((await f.persistence.work('attempts', command.taskId)).every(item => item.adapter === 'model'));
    } finally { await f.close(); }
  }
});

test('eight independent knowledge inspections return exact source and derived passages in one actor turn', async () => {
  let calls = 0, reads: Proposal[] = [], sourceText = '', derivedText = '';
  const f = await fixture(async request => {
    if (++calls === 1) return response(request, reads);
    const results = new Map(request.messages.filter(message => message.role === 'tool').map(message => [message.tool_call_id, JSON.parse(String(message.content))]));
    assert.deepEqual([...results.keys()], reads.map(read => read.id));
    assert.equal(results.get(reads[0]!.id).passages[0].text, sourceText.slice(0, 12));
    assert.equal(results.get(reads[1]!.id).passages[0].text, sourceText.slice(12, 24));
    assert.equal(results.get(reads[2]!.id).passages[0].text, derivedText.slice(0, 10));
    assert.equal(results.get(reads[3]!.id).passages[0].text, derivedText.slice(10, 20));
    assert.equal(results.get(reads[2]!.id).content.mode, 'inference');
    assert.equal(results.get(reads[2]!.id).content.uncertainty, 'tentative');
    assert.equal(results.get(reads[2]!.id).content.scope.description, 'Synthetic parser output.');
    assert.equal(results.get(reads[4]!.id).unavailable, true);
    assert.equal(results.get(reads[5]!.id).passages[0].text, sourceText.slice(24, 36));
    assert.match(results.get(reads[6]!.id).error, /range|offset|invalid/i);
    assert.equal(results.get(reads[7]!.id).passages[0].text, derivedText.slice(20, 30));
    return waitingResponse(request);
  });
  try {
    sourceText = 'Original synthetic text for exact independent passage reads.';
    derivedText = 'Derived synthetic text retains parser qualifications and provenance.';
    const source = await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: sourceText } });
    const derived = (await f.persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{
      recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'statement', mode: 'inference', text: derivedText, uncertainty: 'tentative', scope: { mode: 'contextual', basis: 'inferred', description: 'Synthetic parser output.', entities: [source.recordId] } },
      links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId }],
    }] }))[0]!;
    const inspect = (record: { recordId: string; revisionId: string }, start: number, end: number) => proposal('inspect_knowledge', { recordId: record.recordId, revisionId: record.revisionId, start, end });
    reads = [inspect(source, 0, 12), inspect(source, 12, 24), inspect(derived, 0, 10), inspect(derived, 10, 20),
      proposal('inspect_knowledge', { recordId: randomUUID() }), inspect(source, 24, 36), inspect(derived, 20, 5), inspect(derived, 20, 30)];
    const command = start('Read independent synthetic passages.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    assert.equal(calls, 2); assert.deepEqual(f.faults, []);
    assert.equal((await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'model').length, 2);
    assert.ok((await f.persistence.deletionPlan([source.recordId])).taskIds.includes(command.taskId), 'Every inspected original and derived reference remains in the erasure closure.');
  } finally { await f.close(); }
});

test('oversized inspection batches and batches with a context-changing search perform no reads', async () => {
  for (const mixed of [false, true]) {
    let calls = 0, inspections = 0;
    const batch = Array.from({ length: mixed ? 2 : 9 }, () => proposal('inspect_knowledge', { recordId: randomUUID() }));
    if (mixed) batch.push(proposal('search_knowledge', { query: 'Unrelated context change.', directIds: [] }));
    const f = await fixture(async request => {
      if (++calls === 1) return response(request, batch);
      const results = request.messages.filter(message => message.role === 'tool');
      assert.deepEqual(results.map(message => message.tool_call_id), batch.map(item => item.id));
      assert.ok(results.every(message => String(message.content).includes('entire batch was rejected')));
      return waitingResponse(request);
    });
    const original = f.persistence.knowledge.bind(f.persistence);
    f.persistence.knowledge = (async (...args: unknown[]) => {
      if (args[0] === 'inspectPassage') inspections++;
      return Reflect.apply(original, undefined, args);
    }) as typeof f.persistence.knowledge;
    try {
      const command = start('Reject an invalid inspection batch.'); await f.work.command(command);
      await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
      assert.equal(calls, 2); assert.equal(inspections, 0); assert.deepEqual(f.faults, []);
    } finally { await f.close(); }
  }
});

test('stopping between knowledge reads prevents later reads and exposure of the in-flight result', async () => {
  let calls = 0, inspections = 0, exposed = 0;
  const command = start('Stop an independent inspection batch.');
  const f = await fixture(async request => {
    calls++;
    return response(request, [proposal('inspect_knowledge', { recordId: randomUUID() }), proposal('inspect_knowledge', { recordId: randomUUID() })]);
  });
  const originalKnowledge = f.persistence.knowledge.bind(f.persistence), originalContext = f.persistence.context.bind(f.persistence);
  f.persistence.knowledge = (async (...args: unknown[]) => {
    const value = await Reflect.apply(originalKnowledge, undefined, args);
    if (args[0] === 'inspectPassage' && ++inspections === 1) {
      const task = (await f.persistence.work('task', command.taskId))!;
      await f.work.command({ kind: 'stop', commandId: randomUUID(), taskId: task.id, revision: task.revision });
    }
    return value;
  }) as typeof f.persistence.knowledge;
  f.persistence.context = (async (...args: unknown[]) => {
    if (args[0] === 'expose' && Object.keys(args[2] as object).length) exposed++;
    return Reflect.apply(originalContext, undefined, args);
  }) as typeof f.persistence.context;
  try {
    await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'stopped');
    await f.work.close();
    assert.equal(calls, 1); assert.equal(inspections, 1); assert.equal(exposed, 0); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a stale inspection batch clears its pending offer and answers unread proposals without continuing', async () => {
  let calls = 0, proposed = false, rejected = false, inspections = 0, cleared = false;
  const batch = [proposal('inspect_knowledge', { recordId: randomUUID() }), proposal('inspect_knowledge', { recordId: randomUUID() })];
  const f = await fixture(async request => {
    if (++calls === 1) { proposed = true; return response(request, batch); }
    const results = request.messages.filter(message => message.role === 'tool');
    assert.deepEqual(results.map(message => message.tool_call_id), batch.map(item => item.id));
    assert.match(String(results[0]!.content), /Knowledge lookup failed|context_stale/);
    assert.match(String(results[1]!.content), /not read/);
    return waitingResponse(request);
  });
  const originalContext = f.persistence.context.bind(f.persistence), originalWork = f.persistence.work.bind(f.persistence), originalKnowledge = f.persistence.knowledge.bind(f.persistence);
  f.persistence.context = (async (...args: unknown[]) => {
    if (proposed && !rejected && args[0] === 'expose') { rejected = true; throw new Error('context_stale'); }
    return Reflect.apply(originalContext, undefined, args);
  }) as typeof f.persistence.context;
  f.persistence.knowledge = (async (...args: unknown[]) => {
    if (args[0] === 'inspectPassage') inspections++;
    return Reflect.apply(originalKnowledge, undefined, args);
  }) as typeof f.persistence.knowledge;
  f.persistence.work = (async (...args: unknown[]) => {
    if (rejected && !cleared && args[0] === 'advance') {
      const next = args[3] as { messages?: ChatMessage[]; offerId?: string };
      if (next.messages?.filter(message => message.role === 'tool').length === 2) { assert.equal(next.offerId, undefined); cleared = true; }
    }
    return Reflect.apply(originalWork, undefined, args);
  }) as typeof f.persistence.work;
  try {
    const command = start('Refresh the inspection context.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting').catch(async error => {
      const task = await f.persistence.work('task', command.taskId);
      throw new Error(`${error.message}: ${JSON.stringify({ calls, inspections, cleared, rejected, task, faults: f.faults.map(String) })}`);
    });
    assert.equal(calls, 2); assert.equal(inspections, 0); assert.equal(cleared, true); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('resuming a tools stage retains recorded effects while refreshing unexecuted proposals', async () => {
  let observed: ChatMessage[] = [];
  let offeredTools: ToolSchema[] = [];
  const f = await fixture(async request => { observed = request.messages; offeredTools = request.tools ?? []; return waitingResponse(request); });
  try {
    const command = start('Remember the completed write'); await f.persistence.work('apply', command);
    const claim = (await f.persistence.work('claim', []))!;
    const completed = proposal('write_file', { path: 'already.txt', text: 'already', expectedHash: null });
    const pending = proposal('write_file', { path: 'later.txt', text: 'later', expectedHash: null });
    const modelAttemptId = randomUUID();
    const attempt = (await f.persistence.work('admit', claim, { id: randomUUID(), effectKey: `tool:${modelAttemptId}:${completed.id}`, adapter: 'write_file', request: completed.arguments, resources: [] }, randomUUID())).attempt;
    await f.persistence.work('markSent', claim, attempt.id);
    await f.persistence.work('observe', { id: randomUUID(), attemptId: attempt.id, outcome: 'succeeded', released: true, result: { hash: 'retained-evidence' } });
    await f.persistence.work('advance', claim, 'ready', { version: 1, step: randomUUID(), stage: 'tools', modelAttemptId, proposals: [pending, completed],
      messages: [response({ id: modelAttemptId, model: 'fixture', messages: [] }, [pending, completed]).continuation] }, null);
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'New guidance for this task.' } });
    await f.work.refresh();
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    const results = observed.filter(message => message.role === 'tool');
    assert.match(String(observed[0]?.content), /owner built Ada/i);
    assert.ok(offeredTools.some(tool => tool.function.name === 'select_knowledge'));
    assert.ok(offeredTools.some(tool => tool.function.name === 'read_task_history'));
    assert.ok(!offeredTools.some(tool => tool.function.name === 'prepare_self_change'), 'Refresh context before offering actions');
    assert.ok(!offeredTools.some(tool => tool.function.name === 'register_toolkit'));
    const retained = JSON.parse(results.find(message => message.tool_call_id === completed.id)!.content as string);
    assert.equal(retained.outcome, 'succeeded'); assert.equal(retained.operationId, attempt.operationId);
    assert.equal(retained.result.hash, 'retained-evidence');
    assert.match(String(results.find(message => message.tool_call_id === pending.id)?.content), /No action was dispatched/);
    assert.equal((await f.persistence.work('attempts', command.taskId)).filter(item => item.adapter === 'write_file').length, 1);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('Continue replaces an inaccessible offer instead of repeatedly waiting on it', async () => {
  let calls = 0;
  const f = await fixture(async request => { calls++; return waitingResponse(request); });
  try {
    const source = await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Delete this report context.' } });
    const command = start('Report context'); await f.persistence.work('apply', command);
    const claim = (await f.persistence.work('claim', []))!;
    const offer = await f.persistence.context('offer', command.taskId, claim.revision);
    await f.persistence.work('advance', claim, 'ready', { version: 1, step: randomUUID(), stage: 'model', messages: [], offerId: offer.id }, null);
    const observer = new Database(join(f.directory, 'ada.sqlite'));
    try { observer.prepare('UPDATE knowledge_record SET deleted_at=? WHERE record_id=?').run(new Date().toISOString(), source.recordId); }
    finally { observer.close(); }
    await f.work.refresh();
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    assert.equal(calls, 0);
    const task = (await f.persistence.work('task', command.taskId))!;
    await f.work.command({ kind: 'resume', taskId: task.id, revision: task.revision, commandId: randomUUID() });
    await until(async () => calls === 1 && (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('a task retains a scoped preference through the dispatched knowledge tool and reviews its change', async () => {
  let selections = 0;
  const f = await fixture(async request => {
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer; activation?: { records: { recordId: string; revisionId: string; content: { kind: string; text?: string } }[] } } };
    if (block.knowledge.knowledgeOffer) {
      const offer = block.knowledge.knowledgeOffer; selections++;
      return response(request, [proposal('select_knowledge', { offerId: offer.id,
        selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Retain the report preference and evidence.' })),
        exclusions: [], reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'applicable', reason: 'The retained preference belongs to this task.' })), gaps: [],
      })]);
    }
    const records = block.knowledge.activation!.records;
    if (records.some(record => record.content.kind === 'statement')) return response(request, [proposal('finish_task', { summary: 'Retained the scoped report preference.', files: [], evidence: [] })]);
    const original = records.find(record => record.content.kind === 'source')!;
    return response(request, [proposal('revise_knowledge', { changes: [{ content: { kind: 'statement', mode: 'preference', text: 'Compact report tables.', uncertainty: 'asserted',
      scope: { mode: 'contextual', basis: 'explicit', description: 'Reports.', entities: ['reports'] } },
      links: [{ role: 'derived_from', recordId: original.recordId, revisionId: original.revisionId, span: { start: 0, end: original.content.text!.length, quote: original.content.text } }] }] })]);
  });
  try {
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'I prefer compact report tables.' } });
    const command = start('Retain my report preference.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(selections, 2); assert.deepEqual(f.faults, []);
    const writes = (await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'revise_knowledge');
    assert.equal(writes.length, 1); assert.equal(writes[0]?.outcome, 'succeeded');
    const records = (await f.persistence.knowledge('browse')).records;
    assert.equal(records.length, 4); assert.equal(records.filter(record => record.kind === 'experience').length, 1); assert.equal(records.find(record => record.kind === 'statement')?.origin, 'inference');
  } finally { await f.close(); }
});


test('task digestion records its review without manufacturing another interpretation', async () => {
  const f = await fixture(async request => {
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id,
      selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Inspect the imported note.' })),
      exclusions: [], reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'applicable', reason: 'The original is the material to organize.' })), gaps: [],
    })]);
    const outputs = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content as string));
    const saved = outputs.find(value => value.result?.reviewed === 1);
    if (saved) return response(request, [proposal('finish_task', { summary: 'Kept the original note without a duplicate summary.', files: [], evidence: [saved.operationId] })]);
    const queue = outputs.find(Array.isArray);
    if (!queue) return response(request, [proposal('inspect_knowledge_processing', {})]);
    return response(request, [proposal('revise_knowledge', { changes: [], reviews: queue.map(({ causeSequence, recordId, revisionId, reason }) => ({ causeSequence, recordId, revisionId, reason, rationale: 'The original is already concise and preserves all context.' })) })]);
  });
  try {
    const original = await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'The report is due Friday.' } });
    const command = start('Organize the retained report note.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.deepEqual(await f.persistence.knowledge('inspect', original.recordId), original);
    assert.ok(!(await f.persistence.knowledge('processing') as { recordId: string }[]).some(row => row.recordId === original.recordId));
    assert.deepEqual(f.faults, []);
    const writes = (await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'revise_knowledge');
    assert.equal(writes.length, 1); assert.equal(writes[0]?.outcome, 'succeeded');
  } finally { await f.close(); }
});

test('task imports a multi-batch file through one tool call and reviews new sources before finishing', { timeout: 15000 }, async () => {
  let importCalls = 0;
  const text = Array.from({ length: 75 }, (_, i) => JSON.stringify({ id: `note-${i}`, text: `Retained note ${i}.` })).join('\n');
  const f = await fixture(async request => {
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) return response(request, [proposal('select_knowledge', { offerId: offer.id, selections: [],
      exclusions: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, reason: 'Retained source text is not further work to execute.' })),
      reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'irrelevant', reason: 'These are the imported records, not changes to the import request.' })), gaps: [],
    })]);
    const outputs = request.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content as string));
    const imported = outputs.find(value => value.result?.progress?.complete);
    if (imported) return response(request, [proposal('finish_task', { summary: 'Imported 75 notes.', files: [], evidence: [imported.operationId] })]);
    if (outputs.some(value => value.result?.hash)) { importCalls++; return response(request, [proposal('import_sources', { path: 'notes.jsonl', namespace: 'fixture', format: 'jsonl' })]); }
    return response(request, [proposal('write_file', { path: 'notes.jsonl', text, expectedHash: null })]);
  });
  try {
    const command = start('Retain the notes as original sources.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(importCalls, 1); assert.deepEqual(f.faults, []);
    const attempts = await f.persistence.work('attempts', command.taskId);
    const imported = attempts.filter(attempt => attempt.adapter === 'import_sources');
    assert.equal(imported.length, 1); assert.equal(imported[0]?.outcome, 'succeeded');
    assert.equal((imported[0]?.result as { progress: { ordinal: number } }).progress.ordinal, 75);
  } finally { await f.close(); }
});


test('storage validation preserves actionable details without changing control codes', async () => {
  const f = await fixture(async request => response(request, []));
  try {
    const command = start('History validation');
    await f.persistence.work('apply', command);
    await assert.rejects(f.persistence.work('history', command.taskId, { operationId: randomUUID() }), error => {
      assert.equal((error as Error).message, 'invalid_input');
      assert.match((error as Error & { detail: string }).detail, /not part of this task/);
      return true;
    });
  } finally { await f.close(); }
});

test('compaction retains the note with unverified references and recovers real evidence', async () => {
  let phase = 0, operationId = '';
  const f = await fixture(async request => {
    assert.equal(request.messages[1]?.content, 'Keep the original owner goal.');
    if (phase++ === 0) return response(request, [proposal('read_file', { path: 'evidence.txt' })]);
    if (phase === 2) {
      assert.deepEqual(request.tools?.map(tool => tool.function.name), ['compact_task_context']);
      const previous = lastTool(request)!; operationId = previous.operationId;
      assert.ok(String(previous.result.text).startsWith('Decisive retained evidence.'));
      return response(request, [proposal('compact_task_context', { note: 'The original file was read. Reopen its recorded evidence before reporting.', nextSteps: ['Read the retained operation.'], references: [randomUUID(), operationId] })]);
    }
    if (phase === 3) {
      assert.ok(request.messages.some(message => String(message.content).includes('unresolvedReferences')));
      assert.ok(!JSON.stringify(request.messages).includes('Decisive retained evidence.'));
      return response(request, [proposal('read_task_history', { operationId })]);
    }
    const message = request.messages.filter(message => message.role === 'tool').at(-1)!;
    const evidence = JSON.parse(message.content as string);
    assert.equal(evidence.kind, 'evidence'); assert.equal(evidence.operationId, operationId);
    assert.ok(evidence.content.includes('Decisive retained evidence.'));
    return response(request, [proposal('finish_task', { summary: 'Read and recovered the original observation.', files: [], evidence: [operationId] })]);
  }, () => 5, 16000);
  try {
    const command = start('Keep the original owner goal.');
    await mkdir(join(f.directory, 'workspaces', command.taskId), { recursive: true });
    await writeFile(join(f.directory, 'workspaces', command.taskId, 'evidence.txt'), 'Decisive retained evidence.' + 'x'.repeat(40000));
    await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(phase, 4); assert.deepEqual(f.faults, []);
    assert.equal((await f.persistence.work('attempts', command.taskId)).filter(attempt => attempt.adapter === 'read_file').length, 1);
  } finally { await f.close(); }
});


for (const lookup of ['inspect_knowledge', 'inspect_knowledge_processing', 'inspect_knowledge_evidence', 'inspect_task_experience'] as const) test(`inspected private evidence survives compaction for erasure: ${lookup}`, async () => {
  let calls = 0, targetRecord = '', targetTask = '', secretRecord = '', compacted = false;
  const f = await fixture(async request => {
    calls++;
    if (calls === 1) return response(request, [proposal(lookup, lookup === 'inspect_task_experience' ? { taskId: targetTask } : lookup === 'inspect_knowledge_processing' ? {} : { recordId: targetRecord })]);
    if (calls === 2) {
      assert.deepEqual(request.tools?.map(tool => tool.function.name), ['compact_task_context']);
      compacted = true;
      return response(request, [proposal('compact_task_context', { note: 'The evidence was inspected. Proceed to completion.', nextSteps: ['Finish.'], references: [] })]);
    }
    assert.equal(calls, 3);
    assert.ok(!JSON.stringify(request.messages).includes(secretRecord), 'Compaction removed the inline source identity.');
    return response(request, [proposal('finish_task', { summary: 'Completed.', files: [], evidence: [] })]);
  }, undefined, 1000);
  let db: Database.Database | undefined;
  try {
    const secret = await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'private canary 957' } });
    secretRecord = targetRecord = secret.recordId;
    if (lookup === 'inspect_knowledge_evidence') {
      const record = (await f.persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
        content: { kind: 'statement', mode: 'inference', text: 'Directional observation.', uncertainty: 'tentative', scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
        links: [{ role: 'derived_from', recordId: secret.recordId, revisionId: secret.revisionId }, { role: 'supports', recordId: secret.recordId, revisionId: secret.revisionId }] }] }))[0]!;
      targetRecord = record.recordId;
    }
    if (lookup === 'inspect_task_experience') {
      const source = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'Private outcome origin.' };
      await f.persistence.accept(source);
      const original = (await f.persistence.knowledge('input', source.commandId))!.source; secretRecord = original.recordId;
      const command = start('Observe a separate outcome.'); targetTask = command.taskId;
      assert.ok(command.kind === 'start');
      await f.persistence.work('apply', { ...command, sourceCommandId: source.commandId });
      const claim = (await f.persistence.work('claim'))!;
      await f.persistence.work('advance', claim, 'completed', { result: { summary: 'Recorded outcome.' } }, null);
    }
    const command = start('Finish the inspection fixture.'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(compacted, true); assert.deepEqual(f.faults, []);
    await f.work.close();
    const plan = await f.persistence.deletionPlan([secretRecord]);
    assert.ok(plan.taskIds.includes(command.taskId), 'Durable exposure includes the reader after compaction.');
    await f.persistence.eraseKnowledge(randomUUID(), [secretRecord], plan.fingerprint);
    db = new Database(join(f.directory, 'ada.sqlite'), { readonly: true });
    const row = db.prepare("SELECT count(*) AS n FROM operation WHERE instr(request,'private canary 957')>0").get() as { n: number };
    assert.equal(row.n, 0); assert.equal(await f.persistence.knowledge('inspect', secretRecord), undefined);
    assert.equal((await f.persistence.work('task', command.taskId))?.goal, 'Deleted context');
  } finally { db?.close(); await f.close(); }
});

test('invalid knowledge selections get useful feedback and a fresh offer before execution', async () => {
  let calls = 0, firstOffer = '';
  const f = await fixture(async request => {
    calls++;
    const context = JSON.parse(request.messages.at(-1)!.content as string);
    const offer = context.knowledge.knowledgeOffer as KnowledgeOffer | undefined;
    if (calls === 1) {
      assert.ok(offer); firstOffer = offer.id;
      return response(request, [proposal('select_knowledge', { offerId: offer.id,
        selections: [{ recordId: randomUUID(), revisionId: randomUUID(), purpose: 'Invalid fixture selection.' }], exclusions: [], reviews: [], gaps: [] })]);
    }
    if (calls === 2) {
      assert.ok(offer); assert.notEqual(offer.id, firstOffer);
      assert.match(String(request.messages.filter(m => m.role === 'tool').at(-1)?.content), /outside this offer's candidates/);
      return response(request, [proposal('select_knowledge', { offerId: offer.id, selections: [],
        exclusions: [...offer.candidates.guidance, ...offer.candidates.candidates].map(c => ({ recordId: c.record.recordId, reason: 'Unrelated fixture.' })),
        reviews: offer.changes.map(c => ({ sequence: c.sequence, disposition: 'irrelevant', reason: 'Unrelated fixture.' })), gaps: [] })]);
    }
    assert.equal(calls, 3); assert.ok(!offer);
    return response(request, [proposal('finish_task', { summary: 'Reviewed context.', files: [], evidence: [] })]);
  });
  try {
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Review current context. This context note is available for review.' } });
    const command = start('Review current context'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'completed');
    assert.equal(calls, 3); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});


test('Stop cancels a model that remains running while its result is being polled', async () => {
  let calls = 0;
  const f = await fixture(async request => { calls++; return { ...response(request, []), status: 'running' }; });
  try {
    const command = start('Wait for a model result'); await f.work.command(command);
    await until(async () => calls === 1);
    const task = (await f.persistence.work('task', command.taskId))!;
    await f.work.command({ kind: 'stop', commandId: randomUUID(), taskId: task.id, revision: task.revision });
    await until(async () => (await f.persistence.work('task', task.id))?.status === 'stopped');
    assert.equal(calls, 1);
    const attempts = await f.persistence.work('attempts', task.id);
    assert.equal(attempts[0]?.outcome, 'cancelled'); assert.equal(attempts[0]?.released, true);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});


test('tasks receive the actual Ada source location separately from their scratch workspace', async () => {
  const f = await fixture(async request => {
    const context = JSON.parse(request.messages.at(-1)!.content as string);
    assert.equal(context.adaDevelopment.sourceCheckout, await realpath(process.cwd()));
    assert.ok(context.adaDevelopment.taskWorkspace.endsWith(context.adaDevelopment.taskId));
    assert.notEqual(context.adaDevelopment.sourceCheckout, context.adaDevelopment.taskWorkspace);
    assert.match(String(request.messages[0]?.content), /desktop UI.*styling/i);
    return response(request, [proposal('self_change_contract', {})]);
  });
  try {
    const command = start("Make Ada's chat messages lighter"); await f.work.command(command);
    await until(async () => (await f.persistence.work('attempts', command.taskId)).some(a => a.adapter === 'self_change_contract' && a.outcome === 'succeeded'));
    const task = (await f.persistence.work('task', command.taskId))!;
    await f.work.command({ kind: 'stop', commandId: randomUUID(), taskId: task.id, revision: task.revision });
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});


test('restart recovers only legacy uncertain-relevance waits and Ada continues its own work', async () => {
  let reported = false;
  const f = await fixture(async request => {
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer; changedEvidence?: { records: unknown[] } } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) {
      assert.ok(block.knowledge.changedEvidence, 'Changed-source previews accompany the offer, without duplicating sources already supplied.');
      return response(request, [proposal('select_knowledge', { offerId: offer.id,
        selections: [...offer.candidates.guidance, ...offer.candidates.candidates].filter(item => !item.record.needsReview).map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Retain exact source evidence without guessing its relevance.' })),
        exclusions: [], reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'uncertain', reason: 'The new subject may be unrelated.' })), gaps: [] })]);
    }
    if (!reported) { reported = true; return response(request, [proposal('report_task_progress', { text: 'Confirmed the cause; continuing the authorized repair.' })]); }
    return response(request, [proposal('finish_task', { summary: 'Completed the original authorized fixture work.', files: [], evidence: [] })]);
  });
  try {
    await f.work.suspend();
    const blocked = start('Continue original fixture work'), paused = start('Preserve explicit pause'), question = start('Preserve required owner decision');
    for (const command of [blocked, paused, question]) {
      await f.persistence.work('apply', command);
      const claim = (await f.persistence.work('claim', []))!;
      assert.equal(claim.taskId, command.taskId);
      await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Which image was that?' } });
      const offer = await f.persistence.context('offer', command.taskId, claim.revision);
      const activation = await f.persistence.context('accept', command.taskId, { offerId: offer.id,
        selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Retain original evidence.' })),
        exclusions: [], reviews: offer.changes.map(item => ({ sequence: item.sequence, disposition: 'uncertain', reason: 'Image referent is unknown.' })), gaps: [] });
      const reason = activation.decision.reviews.map(item => item.reason).join('\n');
      await f.persistence.work('advance', claim, 'waiting', { version: 1, step: randomUUID(), stage: 'model', messages: [], blocked: true,
        ...(command === question ? { ownerQuestion: 'Which deployment target?' } : {}) }, reason);
      if (command === paused) {
        const task = (await f.persistence.work('task', command.taskId))!;
        await f.persistence.work('apply', { kind: 'pause', commandId: randomUUID(), taskId: task.id, revision: task.revision });
      }
    }
    await f.work.initialize();
    assert.equal((await f.persistence.work('task', blocked.taskId))?.status, 'ready');
    assert.equal((await f.persistence.work('task', paused.taskId))?.intent, 'pause');
    assert.equal((await f.persistence.work('task', question.taskId))?.status, 'waiting');
    f.work.resumeScheduling();
    await until(async () => (await f.persistence.work('task', blocked.taskId))?.status === 'completed');
    const progress = await f.persistence.work('progress', blocked.taskId);
    assert.ok(progress.some(item => item.message && item.text === 'Confirmed the cause; continuing the authorized repair.'));
    assert.equal((await f.persistence.work('task', paused.taskId))?.intent, 'pause');
    assert.equal((await f.persistence.work('task', question.taskId))?.status, 'waiting');
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});


test('an unclassified transport failure retries the same task instead of requiring owner intervention', async () => {
  let calls = 0;
  const f = await fixture(async request => {
    if (++calls === 1) return { ...response(request, []), status: 'failed', error: 'The model connection failed. Partial output and known usage are retained.' };
    return response(request, [proposal('finish_task', { summary: 'Recovered after a connection error.', files: [], evidence: [] })]);
  });
  try {
    const task = start('Keep going after a transport error'); await f.work.command(task);
    await until(async () => (await f.persistence.work('task', task.taskId))?.status === 'completed');
    assert.equal(calls, 2); assert.equal((await f.persistence.work('task', task.taskId))?.intent, 'run');
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});

test('restart reconciles interrupted model inference and Ada continues without replaying partial tools', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada coordinator restart '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let calls = 0;
  const work = new WorkCoordinator(persistence, {
    async invoke(raw: unknown) { calls++; return response(raw as Invocation, [proposal('finish_task', { summary: 'Continued after restart.', files: [], evidence: [] })]); },
    async attempt(id: string) { return persistence.modelAttempt(id); }, cancel() {},
  }, new LocalTools(directory), 1, () => 1);
  try {
    const task = (await persistence.work('apply', start('Continue the retained task')))[0]!, claim = (await persistence.work('claim'))!;
    await persistence.work('advance', claim, 'ready', { version: 1, stage: 'model', step: 'restart', messages: [] }, null);
    const active = (await persistence.work('claim'))!;
    const attempt = (await persistence.work('admit', active, { id: randomUUID(), effectKey: 'model:restart', adapter: 'model', request: {}, resources: [] }, randomUUID())).attempt;
    await persistence.work('markSent', active, attempt.id);
    await persistence.beginModelAttempt({ id: attempt.id, model: 'fixture', startedAt: new Date().toISOString(), status: 'running', text: 'Partial retained evidence',
      usage: { inputTokens: 10, outputTokens: 2, cost: null, accounting: 'unknown' }, tools: [proposal('run_shell', { command: 'must not execute' })] }, attempt.id);
    await persistence.recoverModelAttempts();
    await work.initialize();
    await until(async () => (await persistence.work('task', task.id))?.status === 'completed');
    assert.equal(calls, 1); assert.equal((await persistence.work('task', task.id))?.intent, 'run');
    assert.equal((await persistence.modelAttempt(attempt.id))?.text, 'Partial retained evidence');
    assert.equal((await persistence.work('attempts', task.id)).filter(item => item.adapter === 'run_shell').length, 0);
  } finally { await work.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});


for (const model of ['z-ai/glm-5.3-flash', 'codex/gpt-6.1-sol', 'local/model', 'example/custom-route', 'example/unconfigured-route', 'opencode/muse-spark-1.3-contributor-free', 'external/agent']) test(`missing model record after restart releases only proposal-only inference: ${model}`, { timeout: 15000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada coordinator restart '));
  let persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const command = { ...start('Continue after the missing inference record'), model };
  let work: WorkCoordinator | undefined, calls = 0;
  try {
    const task = (await persistence.work('apply', command))[0]!, initial = (await persistence.work('claim'))!;
    const completed = (await persistence.work('admit', initial, { id: randomUUID(), effectKey: 'retained-read', adapter: 'read_file', request: { path: 'retained.txt' }, resources: [] }, randomUUID())).attempt;
    await persistence.work('markSent', initial, completed.id);
    await persistence.work('observe', { id: randomUUID(), attemptId: completed.id, outcome: 'succeeded', released: true, result: { content: 'Retained evidence' } });
    const receipt = { role: 'tool' as const, tool_call_id: 'retained-call', content: JSON.stringify({ operationId: completed.operationId, result: { content: 'Retained evidence' } }) };
    await persistence.work('advance', initial, 'ready', { version: 1, stage: 'model', step: 'missing-record', messages: [
      { role: 'assistant', content: null, tool_calls: [{ id: 'retained-call', type: 'function', function: { name: 'read_file', arguments: '{"path":"retained.txt"}' } }] }, receipt,
    ] }, null);
    const active = (await persistence.work('claim'))!;
    const inference = (await persistence.work('admit', active, { id: randomUUID(), effectKey: 'model:missing-record', adapter: 'model', request: { model, messages: [], tools: [] }, resources: [{ key: `model:${model}`, mode: 'write' }] }, randomUUID())).attempt;
    await persistence.work('markSent', active, inference.id);
    assert.equal(await persistence.modelAttempt(inference.id), undefined);
    await persistence.close();
    persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    work = new WorkCoordinator(persistence, {
      state(): ModelState { return { configuration: { version: 1, selected: 'example/custom-route', routes: [{ model: 'example/custom-route', providers: [], charging: 'paid', providerSelection: 'automatic' }], embedding: null }, catalog: [], embeddingMetadata: null, configured: true, liveVerified: [] }; },
      async invoke(raw: unknown) {
        calls++; const request = raw as Invocation;
        assert.notEqual(request.id, inference.id);
        assert.ok(request.messages.some(message => message.role === 'tool' && message.content === receipt.content));
        return response(request, [proposal('finish_task', { summary: 'Recovered inference only.', files: [], evidence: [completed.operationId] })]);
      },
      async attempt(id: string) { return persistence.modelAttempt(id); }, cancel() {},
    }, new LocalTools(directory), 1, () => 0);
    const faults: unknown[] = []; work.on('fault', error => faults.push(error));
    await work.initialize();
    const direct = !['opencode/muse-spark-1.3-contributor-free', 'external/agent', 'example/unconfigured-route'].includes(model);
    if (direct) await until(async () => (await persistence.work('task', task.id))?.status === 'completed');
    const attempts = await persistence.work('attempts', task.id), recovered = attempts.find(attempt => attempt.id === inference.id)!;
    assert.equal(recovered.released, direct);
    assert.equal(recovered.outcome, direct ? 'failed' : 'uncertain');
    assert.equal(attempts.filter(attempt => attempt.adapter === 'read_file').length, 1);
    assert.equal(calls, direct ? 1 : 0); assert.deepEqual(faults, []);
    if (direct) assert.equal((recovered.result as ModelAttempt).usage.accounting, 'unknown');
    else assert.equal((await persistence.work('task', task.id))?.status, 'recovering');
  } finally {
    await work?.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada coordinator restart '));
    await rm(directory, { recursive: true, force: true });
  }
});

test('foreground conversation cancels and settles background review inference before returning its GPU slot', { timeout: 15000 }, async () => {
  let running = false, released = false, observedBudget: unknown;
  const f = await fixture(async (request, signal) => {
    observedBudget = JSON.parse(request.messages.at(-1)!.content as string).memoryReviewBudget;
    running = true;
    await new Promise<void>(resolve => { if (signal?.aborted) resolve(); else signal?.addEventListener('abort', () => resolve(), { once: true }); });
    await new Promise(resolve => setTimeout(resolve, 25));
    released = true;
    return { ...response(request, []), status: 'interrupted', error: 'Foreground input interrupted this fixture.' };
  });
  try {
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Background evidence.' } });
    const review = (await f.persistence.reviews('poll', 'local/fixture'))!;
    await f.work.refresh(); await until(async () => running);
    assert.deepEqual(observedBudget, { used: 0, limit: 16 });
    await f.persistence.accept({ version: 1, commandId: randomUUID(), conversationId: 'main', content: 'Foreground fixture input.' });
    await f.work.yieldToConversation();
    assert.equal(released, true, 'Yield must await model settlement before foreground inference starts.');
    const task = (await f.persistence.work('task', review.id))!;
    assert.equal(task.intent, 'run'); assert.equal(task.status, 'ready');
    const attempts = await f.persistence.work('attempts', review.id);
    assert.equal(attempts.filter(attempt => attempt.adapter === 'model').length, 1);
    assert.equal(attempts.find(attempt => attempt.adapter === 'model')?.released, true);
    assert.equal(await f.persistence.work('claim'), undefined);
    assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});


test('output-limited inference blocks with actionable settings guidance and does not retry partial tools', async () => {
  let calls = 0;
  const f = await fixture(async request => { calls++; return { ...response(request, []), status: 'limited', finishReason: 'length', text: 'Partial response.' }; });
  try {
    const command = start('Output limit fixture'); await f.work.command(command);
    await until(async () => (await f.persistence.work('task', command.taskId))?.status === 'waiting');
    const task = (await f.persistence.work('task', command.taskId))!;
    assert.match(task.waitReason!, /output token limit/); assert.match(task.waitReason!, /generation settings/);
    assert.equal(calls, 1); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});


test('purpose-specific reviews can select evidence and reach the full native tool offer within the loaded window', async () => {
  let calls = 0, reachedInsightTool = false;
  const f = await fixture(async request => {
    calls++;
    const block = JSON.parse(request.messages.at(-1)!.content as string) as { knowledge: { knowledgeOffer?: KnowledgeOffer } };
    const offer = block.knowledge.knowledgeOffer;
    if (offer) {
      const answer = response(request, [proposal('select_knowledge', { offerId: offer.id,
        selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Review the supplied current evidence.' })),
        exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Current batch evidence.' })), gaps: [] })]);
      return { ...answer, usage: { ...answer.usage, inputTokens: Math.ceil(Buffer.byteLength(JSON.stringify(request.messages)) / 4), inputScope: 'request' } };
    }
    reachedInsightTool = Boolean(request.tools?.some(tool => tool.function.name === 'report_memory_insight'));
    assert.ok(reachedInsightTool, 'Projection must admit the complete post-selection review tool offer.');
    const system = request.messages[0]!.content; assert.ok(typeof system === 'string');
    assert.ok(system.includes('native finish_task tool alone'));
    assert.ok(!system.includes('The task goal is the owner'));
    return response(request, [proposal('finish_task', { summary: 'No change in this protocol fixture.', files: [], evidence: [] })]);
  }, () => 5, 32768, undefined, { contextLength: 32768, maxOutputTokens: 8192 });
  try {
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Review this retained source.' } });
    const review = (await f.persistence.reviews('schedule', 'fixture'))!; await f.work.refresh();
    await until(async () => (await f.persistence.work('task', review.id))?.status === 'completed');
    assert.equal(calls, 2); assert.equal(reachedInsightTool, true); assert.deepEqual(f.faults, []);
  } finally { await f.close(); }
});
