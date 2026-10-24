import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { RuntimeServer } from '../apps/server/src/self-change/host.ts';
import type { startServer } from '../apps/server/src/http.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { Checkpoints } from '../apps/server/src/checkpoints.ts';
import { RuntimeReleases, sameRelease } from '../apps/server/src/self-change/releases.ts';
import { parseInput } from '../packages/protocol/src/index.ts';

/** Generic lifetime fixtures use fabricated code identities and intentionally have no plugin host. */
export async function startFixtureServer(directory:string,options?:Parameters<typeof startServer>[1]):Promise<RuntimeServer>{
  const persistence=new Persistence(join(directory,'ada.sqlite'));await persistence.ready;
  const checkpoints=new Checkpoints(directory,persistence),releases=new RuntimeReleases(directory),token=randomUUID();let suspended=options?.suspended??false;
  const server=createServer((request,response)=>{void(async()=>{
    const answer=(status:number,value:unknown)=>{response.writeHead(status,{'Content-Type':'application/json'});response.end(JSON.stringify(value));};
    if(request.headers.authorization!=='Bearer '+token){answer(401,{});return;}
    if(request.method==='GET'&&request.url==='/v1/health'){answer(200,{maintenance:suspended});return;}
    let text='';for await(const chunk of request)text+=chunk;
    if(request.method==='POST'&&request.url==='/v1/input'){answer(200,await persistence.accept(parseInput(JSON.parse(text))));return;}
    if(request.method==='POST'&&request.url==='/v1/runtime/restore'){
      const body=JSON.parse(text),prior=(await releases.switches()).find(item=>item.request.id===body.id);
      if(prior){if(prior.request.mode!=='restore'||!sameRelease(prior.request.expected,body.expected))throw new Error('Conflicting fixture restoration.');answer(200,{requested:true,id:body.id});return;}
      const selection=await releases.selection();if(!selection||!sameRelease(selection.current,body.expected))throw new Error('The fixture runtime changed.');
      answer(200,await releases.request({id:body.id,taskId:null,target:selection.previous,expected:selection.current,mode:'restore',reason:'Owner requested restoration from Recovery.',createdAt:new Date().toISOString()}));return;
    }
    answer(404,{});
  })().catch(error=>{response.writeHead(500);response.end(error instanceof Error?error.message:'Fixture request failed.');});});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();if(!address||typeof address==='string')throw new Error('Fixture listener failed.');
  return{
    connection:{version:1,port:address.port,token,instanceId:randomUUID(),pid:process.pid},
    async prepareRuntimeSwitch(){suspended=true;return checkpoints.create();},
    async cancelRuntimeSwitch(){},
    async resumeRuntime(){suspended=false;},
    async preparePluginResume(){},
    async verifyPluginCompositionStartup(){throw new Error('A plugin-less fixture cannot activate a real composition.');},
    switchReady:(taskId,attemptId,request,adapter)=>persistence.work('runtimeSwitchReady',taskId,attemptId,request,adapter),
    async close(){await new Promise<void>(resolve=>{server.close(()=>resolve());server.closeAllConnections();});await persistence.close();}
  };
}
