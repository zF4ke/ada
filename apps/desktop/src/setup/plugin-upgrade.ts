import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { SetupPluginPreparationState } from '../../../../packages/protocol/src/self-change.ts';
import { OwnedStdio } from '../../../server/src/work/owned-stdio.ts';
import { processEnvironment } from '../../../server/src/work/process.ts';
import { atomicJson, optionalJson } from '../../../../packages/plugins/src/files.ts';
import { PluginSelections } from '../../../../packages/plugins/src/state.ts';

/** Setup owns preparation, while the installed application continues ordinary work. */
export class SetupPluginPreparation {
  private process?:OwnedStdio;
  private completion:Promise<void>=Promise.resolve();
  private current?:SetupPluginPreparationState;
  constructor(private readonly source:string,private readonly data:string){}
  async state():Promise<SetupPluginPreparationState|null>{
    if(this.current)return this.current;
    const last=await optionalJson<{id:string}>(join(this.data,'plugin-compositions/setup-last.json'));
    if(!last||!/^[a-f0-9-]{36}$/i.test(last.id))return null;
    const saved=await optionalJson<SetupPluginPreparationState&{ownerPid?:number}>(join(this.data,'plugin-compositions/setup-preparations',last.id+'.json'));
    if(saved&&['checking','building'].includes(saved.status)&&saved.ownerPid){try{process.kill(saved.ownerPid,0);}catch(error){if((error as NodeJS.ErrnoException).code==='ESRCH')return{...saved,status:'failed',error:'Preparation was interrupted. The working version and pending build inputs were retained. Review or cancel the pending composition before retrying.'};}}
    return saved;
  }
  async start(namespace:'plugins'|'desktop-plugins'){
    if(this.process)throw new Error('A compatible build is already preparing.');
    if(!['plugins','desktop-plugins'].includes(namespace))throw new Error('Choose the local plugin namespace to preserve.');
    const id=randomUUID(),runtime=join(resolve(this.source),'resources/plugin-host');
    this.current={id,status:'checking',progress:null};
    const child=this.process=new OwnedStdio({executable:join(runtime,'node.exe'),arguments:[join(runtime,'plugin-upgrade-worker.cjs'),resolve(this.source),resolve(this.data),namespace,id],cwd:runtime,env:processEnvironment(this.data,runtime)},join(runtime,'AdaJob.exe'));
    let finished!:()=>void;this.completion=new Promise(resolve=>{finished=resolve;});
    let pending='';child.stderr.resume();child.stdin.on('error',()=>{});child.stdout.setEncoding('utf8');
    child.stdout.on('data',(bytes:string)=>{pending+=bytes;if(pending.length>1_000_000){child.kill();return;}let newline;while((newline=pending.indexOf('\n'))>=0){const line=pending.slice(0,newline);pending=pending.slice(newline+1);try{const state=JSON.parse(line) as SetupPluginPreparationState;if(state.id===id&&['checking','building','ready','failed','cancelled'].includes(state.status))this.current=state;}catch{child.kill();}}});
    const closed=()=>{this.process=undefined;finished();if(this.current&&['checking','building'].includes(this.current.status))this.current={...this.current,status:'failed',error:'Preparation stopped before its owned worker confirmed completion. The working version and retained inputs remain available.'};};
    child.once('close',closed);child.once('error',closed);return this.current;
  }
  async cancel(){
    const child=this.process;
    if(child)await this.close();
    const state=await this.state(),change=state?.pendingChange??state?.prepared;
    if(!state||!change)return state;
    const selections=new PluginSelections(this.data,'0'.repeat(64),change.namespace),current=await selections.read();
    const completed=state.status==='ready'&&!current.pending;
    if(!completed&&(current.active.generation!==change.generation||current.pending&&current.pending.id!==change.pendingId))throw new Error('The pending composition changed. The newer selection was preserved.');
    if(current.pending)await selections.cancel(change.generation,change.pendingId);
    this.current={...state,status:'cancelled',prepared:undefined,pendingChange:undefined};
    await atomicJson(join(this.data,'plugin-compositions/setup-preparations',state.id+'.json'),this.current);
    return this.current;
  }
  async close(){
    const child=this.process;if(!child)return;
    try{child.stdin.write('cancel\n');}catch{/* A worker can finish between the close request and its input write. */}
    let timer:ReturnType<typeof setTimeout>|undefined;
    const graceful=await Promise.race([this.completion.then(()=>true),new Promise<false>(resolve=>{timer=setTimeout(()=>resolve(false),15000);})]);
    if(timer)clearTimeout(timer);
    if(!graceful){child.kill();await this.completion;}
    if(!child.released())throw new Error('Preparation cleanup was not confirmed. The pending build and working version were retained for recovery.');
  }
}
