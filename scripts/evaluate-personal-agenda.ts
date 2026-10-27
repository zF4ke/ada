import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {ConversationStore} from '../apps/server/src/store.ts';
import {Persistence} from '../apps/server/src/persistence.ts';
import {ConversationInterpreter} from '../apps/server/src/conversation/interpreter.ts';
import {parseModelRequest} from '../apps/server/src/models/request.ts';
import type {ModelAttempt,ModelState} from '../packages/protocol/src/models.ts';

async function main(){
 if(!process.argv.includes('--live'))throw new Error('Pass --live for synthetic Codex-only qualification.');
 const directory=await mkdtemp(join(tmpdir(),'Ada multilingual agenda ')),store=new ConversationStore(join(directory,'ada.sqlite'));
 const model='codex/gpt-6.1-sol', date=new Intl.DateTimeFormat('pt-PT',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/Lisbon'}).format(new Date());
 const seed=(content:string,meaning?:string)=>{const source={version:1 as const,conversationId:'main' as const,commandId:randomUUID(),content};store.accept(source);const request=parseModelRequest({id:randomUUID(),model:'fixture',messages:[{role:'user',content:JSON.stringify({currentSource:source,history:{mode:'append',items:[]}})}]});store.interpretation.prepare(source.commandId,request);const span={start:0,end:content.length,quote:content};store.interpretation.commit(source.commandId,request.id,meaning?[{kind:'note',meaning,span}]:[{kind:'reply',text:'Entendido.',span}]);return store.interpretation.get(source.commandId)!;};
 seed(`No dia ${date} tenho de levar a maquete ao atelier até às 17h. É uma obrigação minha, não é um pedido para executares.`,`O dono deve entregar a maquete no atelier no dia ${date} até às 17h.`);
 const done=seed(`No dia ${date} também tenho de buscar o casaco na lavandaria.`,`O dono deve buscar o casaco na lavandaria no dia ${date}.`);
 const completed=seed('Já fui à lavandaria buscar o casaco. Essa tarefa está concluída.','A recolha do casaco na lavandaria foi concluída.');
 const completion=store.knowledge.inspect(completed.knowledgeIds![0]!)!;
 assert.equal(completion.content.kind,'statement');if(completion.content.kind!=='statement')throw new Error('Expected retained statement.');
 store.knowledge.commit({id:randomUUID(),causeId:randomUUID(),changes:[{recordId:completion.recordId,revisionId:randomUUID(),baseRevisionId:completion.revisionId,content:completion.content,links:[...completion.links,{role:'qualifies',recordId:done.knowledgeIds![0]!}]}]});
 for(let index=0;index<40;index++)seed(`A cor do cartão de amostra ${index} é azul. Apenas conversa sobre amostras.`);
 seed('O último teste do Google devolveu invalid_grant. O calendário e as tarefas não estão acessíveis.','O acesso ao Google está indisponível por invalid_grant.');
 store.close();
 const persistence=new Persistence(join(directory,'ada.sqlite'));await persistence.ready;
 await persistence.saveModelConfiguration({version:1,selected:model,routes:[{model,providers:['codex'],charging:'subscription',effort:'low'}],embedding:null});
 const connection=JSON.parse(await readFile(join(process.env.LOCALAPPDATA!,'Ada/connection.json'),'utf8')) as {port:number;token:string};
 const api=async<T>(path:string,body?:unknown):Promise<T>=>{const response=await fetch(`http://127.0.0.1:${connection.port}/v1/models${path}`,{headers:{Authorization:`Bearer ${connection.token}`,'Content-Type':'application/json'},signal:AbortSignal.timeout(20_000),...(body===undefined?{}:{method:'POST',body:JSON.stringify(body)})});if(!response.ok)throw new Error(`Model API returned ${response.status}.`);return response.json() as Promise<T>;};
 const sessionId='agenda-qualification-'+randomUUID();
 const state=await api<ModelState>('');assert.ok(state.configuration.routes.some(route=>route.model===model&&route.charging==='subscription'));
 const attempts=new Map<string,ModelAttempt>();const calls:unknown[]=[];
 const observed={state:()=>({...state,configuration:{...state.configuration,selected:model}}),contextWindow:async()=>200_000,contextLimits:async()=>({contextLength:200_000}),attempt:async(id:string)=>{const a=await api<ModelAttempt>(`/attempt?id=${id}`);if(a)attempts.set(id,a);return a;},invoke:async(request:ReturnType<typeof parseModelRequest>)=>{for(const message of request.messages)for(const call of message.tool_calls??[])calls.push({name:call.function.name,args:JSON.parse(call.function.arguments)});return api<ModelAttempt>('/invoke',{...request,sessionId,generation:{reasoningEffort:'low'}});}};
 const interpreter=new ConversationInterpreter(persistence,observed,{refresh:async()=>{}});let fault:unknown;interpreter.on('fault',error=>{fault=error});
 try{
 const commandId=randomUUID(),began=Date.now();await persistence.accept({version:1,conversationId:'main',commandId,content:'What obligations are outstanding today?'});interpreter.kick();let handling;
 while(Date.now()-began<240_000){if(fault)throw fault;handling=await persistence.interpretation('get',commandId);if(handling&&!['pending','interpreting'].includes(handling.status))break;await delay(100);}
 const answer=handling?.consequences.filter(item=>item.kind==='reply').map(item=>item.text).join('\n')??'';
 const report={passed:handling?.status==='handled'&&/maquete|model|maquette/i.test(answer)&&/17|5\s*p/i.test(answer),model,semantic:false,olderThanRecentWindow:true,googleUnavailable:true,answer,calls,attempts:[...attempts.values()].map(a=>({id:a.id,status:a.status,usage:a.usage})),elapsedMs:Date.now()-began};
 await writeFile('artifacts/agenda-multilingual-live.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
 assert.equal(handling?.status,'handled',handling?.error);assert.match(answer,/maquete|model|maquette/i);assert.match(answer,/17|5\s*p/i);
 assert.equal((await persistence.work('snapshot')).tasks.length,0,'An answer from retained notes must not manufacture an execution task.');
 assert.ok(!/pick up (?:the |your )?coat/i.test(answer)||/already|completed|done|collected/i.test(answer),'The completed errand must not be outstanding.');
 }finally{await interpreter.close();await persistence.close();assert.equal(dirname(resolve(directory)),resolve(tmpdir()));await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
}
void main().catch(e=>{console.error(e);process.exitCode=1});
