import type Database from 'better-sqlite3';
import type { Task } from '../../../../packages/protocol/src/work.ts';
import type { ChatMessage } from '../models/request.ts';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { readContextJson, storeContextJson } from '../context-storage.ts';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

export const followUpCandidateLimit = 5;
const marker = '{"$adaTaskContext":';
export const hasTaskContextReference = (messages: ChatMessage[]) => messages.some(message => message.role === 'user' && typeof message.content === 'string' && message.content.startsWith(marker));

/** Offer five delivered terminal outcomes. Reuse is selected for the current owner request. */
export function conversationTasks(db: Database.Database, targetId: string | null, receivedAt: string) {
  return (db.prepare(`WITH candidates AS (SELECT task_id FROM task WHERE purpose='owner' AND parent_task_id IS NULL AND status IN ('completed','failed','stopped')
    AND json_extract(continuation,'$.answerDelivery.at')<=?
    AND NOT EXISTS(SELECT 1 FROM erased_task e WHERE e.task_id=task.task_id)
    ORDER BY json_extract(continuation,'$.answerDelivery.sequence') DESC,task_id DESC LIMIT ?)
    SELECT task_id AS id,goal,revision,intent,status,wait_reason AS waitReason,created_at AS createdAt,updated_at AS updatedAt,
    CASE WHEN status IN ('completed','failed','stopped') AND (task_id=? OR task_id IN (SELECT task_id FROM candidates)) THEN 1 ELSE 0 END AS reusableContext
    FROM task WHERE purpose='owner' AND (status NOT IN ('completed','failed','stopped') OR task_id=? OR task_id IN (SELECT task_id FROM candidates))
    AND NOT EXISTS(SELECT 1 FROM erased_task e WHERE e.task_id=task.task_id) ORDER BY created_at,task_id`).all(receivedAt,followUpCandidateLimit,targetId,targetId) as
    {id:string;goal:string;revision:number;intent:string;status:string;waitReason:string|null;createdAt:string;updatedAt:string;reusableContext:number}[])
    .map(row=>({...row,reusableContext:Boolean(row.reusableContext)}));
}

type Snapshot = { sourceTaskId:string; sourceRevision:number; sourceCreatedAt:string; sourceCompletedAt:string|null; sourceStatus?:Task['status']; partial?:boolean; qualifications?:string[]; maximumAttemptRowid?:number; ownerSource:unknown; goal:string; result:unknown; messages:ChatMessage[]; workspace:{path:string;availableAtCreation:boolean}; previous?:Snapshot; depth:number };
function maximumAttemptRowid(db:Database.Database,taskId:string) { return (db.prepare('SELECT coalesce(max(a.rowid),0) value FROM operation_attempt a JOIN operation o USING(operation_id) WHERE o.task_id=?').get(taskId) as {value:number}).value; }
function retained(db:Database.Database,taskId:string):Snapshot|undefined {
  const row=db.prepare(`SELECT d.hash,d.bytes FROM context_reference r JOIN context_document d ON d.hash=r.document WHERE r.kind='task-context' AND r.owner=?`).get(taskId) as {hash:string;bytes:number}|undefined;
  return row ? JSON.parse(readContextJson(db,JSON.stringify({$adaContext:{version:1,...row}}))) as Snapshot : undefined;
}

/** Snapshot historical observations, never execution identity, leases or partial-source proposals. */
export function inheritTaskContext(db:Database.Database,task:Task,source:Task,revision:number) {
  if(!db.inTransaction)throw new Error('Context inheritance requires the task creation transaction.');
  if(task.status!=='ready'||task.revision!==1||task.generation||task.continuation||task.intent!=='run'||task.purpose==='memory-review'||!task.sourceCommandId)
    throw new CommandError('conflict','Context can only be inherited when creating new owner work.');
  const input=db.prepare(`SELECT c.received_at AS receivedAt,h.explicit_task_id AS targetId FROM input_command c JOIN input_handling h USING(command_id) WHERE c.command_id=?`).get(task.sourceCommandId) as {receivedAt:string;targetId:string|null}|undefined;
  const eligible=input&&conversationTasks(db,input.targetId,input.receivedAt).some(item=>item.id===source.id&&item.reusableContext);
  if(!eligible||source.revision!==revision||!['completed','failed','stopped'].includes(source.status)||source.purpose==='memory-review'||task.id===source.id||db.prepare('SELECT 1 FROM erased_task WHERE task_id=?').get(source.id))
    throw new CommandError('conflict','Choose the terminal task explicitly to reuse context outside the last five delivered outcomes. The selected task must remain completed, failed or stopped at the observed revision.');
  const state=source.continuation as {messages?:ChatMessage[];result?:unknown;answerDelivery?:{at?:string}}|null;
  const ownerSource=source.sourceCommandId?db.prepare(`SELECT c.command_id AS commandId,c.received_at AS receivedAt,r.record_id AS recordId,r.revision_id AS revisionId,p.inline_text AS content
    FROM input_command c JOIN knowledge_revision r ON r.revision_id=c.source_revision_id JOIN payload p ON p.payload_id=r.content_payload_id WHERE c.command_id=? AND p.deleted_at IS NULL`).get(source.sourceCommandId)??null:null;
  const previous=retained(db,source.id);
  const partial=source.status!=='completed';
  const messages=(partial?[]:state?.messages??[]).map(({role,content,tool_calls,tool_call_id,images})=>({role,content,
    ...(tool_calls?{tool_calls}:{}),...(tool_call_id?{tool_call_id}:{}),...(images?{images}:{})}));
  const workspace=resolve(dirname(db.name),'workspaces',source.id);
  const snapshot:Snapshot={sourceTaskId:source.id,sourceRevision:source.revision,sourceCreatedAt:source.createdAt,sourceCompletedAt:state?.answerDelivery?.at??null,sourceStatus:source.status,partial,
    qualifications:partial?['This source did not complete successfully. Its retained result may be partial; verify individual operation outcomes.','Earlier messages and pending proposals are omitted. Read bounded historical receipts as needed; the source is not resumed.']:[],
    maximumAttemptRowid:maximumAttemptRowid(db,source.id),ownerSource,goal:source.goal,result:state?.result??null,messages,workspace:{path:workspace,availableAtCreation:existsSync(workspace)},
    ...(previous&&previous.depth<32?{previous}:{}),depth:(previous?.depth??0)+1};
  storeContextJson(db,'task-context',task.id,JSON.stringify(snapshot));
  db.prepare('INSERT OR IGNORE INTO task_context_dependency VALUES(?,?)').run(task.id,source.id);
  return {role:'user' as const,content:JSON.stringify({$adaTaskContext:{taskId:source.id,revision:source.revision}})};
}

export function resolveTaskContext(db:Database.Database,taskId:string,messages:ChatMessage[]):ChatMessage[] {
  let snapshot:Snapshot|undefined;
  return messages.map(message=>{
    if(message.role!=='user'||typeof message.content!=='string'||!message.content.startsWith(marker))return message;
    snapshot??=retained(db,taskId);
    const reference=JSON.parse(message.content).$adaTaskContext;
    if(!snapshot||reference.taskId!==snapshot.sourceTaskId||reference.revision!==snapshot.sourceRevision)throw new Error('Inherited task context is missing or changed.');
    return {role:'user',content:JSON.stringify({previousTaskContext:snapshot,authority:'historical_evidence',priorActionsAlreadyExecuted:snapshot.partial!==true,sourceExecutionStateInherited:false,
      retrieval:{tool:'read_task_history',taskId:snapshot.sourceTaskId}})};
  });
}

export function inheritedHistoryScope(db:Database.Database,taskId:string,sourceId:string):{maximumAttemptRowid:number}|undefined{
  if(db.prepare('SELECT 1 FROM erased_task WHERE task_id IN (?,?)').get(taskId,sourceId))return undefined;
  let snapshot=retained(db,taskId);
  const visited=new Set<string>();
  while(snapshot&&visited.size<1024&&!visited.has(snapshot.sourceTaskId)){
    const source=db.prepare('SELECT revision FROM task WHERE task_id=? AND NOT EXISTS(SELECT 1 FROM erased_task WHERE task_id=?)').get(snapshot.sourceTaskId,snapshot.sourceTaskId) as {revision:number}|undefined;
    if(!source)return undefined;
    const bounded=Number.isSafeInteger(snapshot.maximumAttemptRowid)&&snapshot.maximumAttemptRowid! >= 0;
    // Legacy snapshots have no cutoff. Only an unchanged source can qualify them.
    if(!bounded&&source.revision!==snapshot.sourceRevision)return undefined;
    if(snapshot.sourceTaskId===sourceId)return{maximumAttemptRowid:bounded?snapshot.maximumAttemptRowid!:maximumAttemptRowid(db,sourceId)};
    visited.add(snapshot.sourceTaskId);
    snapshot=snapshot.previous??(!bounded?retained(db,snapshot.sourceTaskId):undefined);
  }
  return undefined;
}
export function mayReadInheritedHistory(db:Database.Database,taskId:string,sourceId:string){return Boolean(inheritedHistoryScope(db,taskId,sourceId));}

/** Project oversized inherited data, preserving its immutable snapshot and source journal. */
export function projectInheritedContext(message:ChatMessage,budget:number):ChatMessage{
  if(message.role!=='user'||typeof message.content!=='string'||Buffer.byteLength(message.content)<=budget)return message;
  let payload;
  try{payload=JSON.parse(message.content);}catch{return message;}
  const source=payload?.previousTaskContext as Snapshot|undefined;
  if(!source||payload.authority!=='historical_evidence'||!(payload.priorActionsAlreadyExecuted===true||source.partial===true&&payload.sourceExecutionStateInherited===false)||typeof source.sourceTaskId!=='string'||!Array.isArray(source.messages))return message;
  for(const [count,characters] of [[16,8192],[8,4096],[4,1024],[0,256]] as const){
    const shorten=(text:unknown)=>{
      if(typeof text!=='string')return undefined;
      let end=Math.min(text.length,characters);
      if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]??'')&&/[\uDC00-\uDFFF]/.test(text[end]??''))end--;
      return text.slice(0,end);
    };
    const owner=source.ownerSource as Record<string,unknown>|null;
    const result=source.result as {summary?:string;files?:unknown[]}|null;
    const preview={sourceTaskId:source.sourceTaskId,sourceRevision:source.sourceRevision,sourceCreatedAt:source.sourceCreatedAt,sourceCompletedAt:source.sourceCompletedAt,sourceStatus:source.sourceStatus,partial:source.partial,qualifications:source.qualifications,maximumAttemptRowid:source.maximumAttemptRowid,
      goal:shorten(source.goal),ownerSource:owner?{...owner,content:shorten(owner.content)}:null,
      result:{summary:shorten(result?.summary),files:result?.files?.slice(0,4)},workspace:source.workspace,
      previous:source.previous?{sourceTaskId:source.previous.sourceTaskId,sourceRevision:source.previous.sourceRevision}:undefined,
      messages:(count?source.messages.slice(-count):[]).map(item=>({role:item.role,content:shorten(item.content),tool_call_id:item.tool_call_id,images:item.images,
        tool_calls:item.tool_calls?.map(call=>({id:call.id,function:{name:call.function.name,arguments:shorten(call.function.arguments)}}))}))};
    const content=JSON.stringify({...payload,previousTaskContext:preview,contextOmitted:true,retrieval:{tool:'read_task_history',taskId:source.sourceTaskId}});
    if(Buffer.byteLength(content)<=budget)return {...message,content};
  }
  return message;
}
