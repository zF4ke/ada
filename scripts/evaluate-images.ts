import question from '../resources/prompts/tests/image-conformance.md';
import { readFile, writeFile, mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { ImageInspector } from '../apps/server/src/work/images.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import type { ModelAttempt, ModelState } from '../packages/protocol/src/models.ts';

function fixtureImage() {
  const width = 400, height = 240, pixels = Buffer.alloc((width*3+1)*height, 255);
  for (let y=0;y<height;y++) pixels[y*(width*3+1)] = 0;
  const pixel = (x: number, y: number, color: number[]) => { const p=y*(width*3+1)+1+x*3; for(let c=0;c<3;c++) pixels[p+c]=color[c]!; };
  for (let y=120;y<184;y++) for(let x=40;x<104;x++) pixel(x,y,[20,80,220]);
  for (let y=118;y<182;y++) for(let x=248;x<312;x++) if((x-280)**2+(y-150)**2<=32**2) pixel(x,y,[240,130,20]);
  const font: Record<string,string[]> = { A:['01110','10001','10001','11111','10001','10001','10001'], D:['11110','10001','10001','10001','10001','10001','11110'],
    '7':['11111','00001','00010','00100','01000','01000','01000'], B:['11110','10001','10001','11110','10001','10001','11110'] };
  [...'ADA 7B'].forEach((letter,index)=>font[letter]?.forEach((row,y)=>[...row].forEach((bit,x)=>{ if(bit==='1') for(let dy=0;dy<5;dy++) for(let dx=0;dx<5;dx++) pixel(40+index*30+x*5+dx,30+y*5+dy,[20,20,20]); })));
  const chunk = (type: string, body: Buffer) => {
    const payload=Buffer.concat([Buffer.from(type),body]); let crc=0xffffffff;
    for(const byte of payload) { crc^=byte; for(let b=0;b<8;b++) crc=(crc>>>1)^((crc&1)?0xedb88320:0); }
    const length=Buffer.alloc(4), checksum=Buffer.alloc(4); length.writeUInt32BE(body.length); checksum.writeUInt32BE((crc^0xffffffff)>>>0);
    return Buffer.concat([length,payload,checksum]);
  };
  const header=Buffer.alloc(13); header.writeUInt32BE(width,0); header.writeUInt32BE(height,4); header[8]=8; header[9]=2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
async function main() {
  if (!process.argv.includes('--live')) { console.log('Use --live to run one image check through the selected enabled model and normal cost ledger.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'Ada vision evaluation '));
  const persistence = new Persistence(join(directory,'ada.sqlite')); await persistence.ready;
  const isolated = process.argv.includes('--codex');
  let models: ModelService | undefined;
  if (isolated) {
    await persistence.saveModelConfiguration({ version: 1, selected: 'codex/gpt-6-astra', routes: [{ model: 'codex/gpt-6-astra', providers: ['codex'], charging: 'subscription' }], embedding: null });
    models = new ModelService(persistence, directory); await models.initialize();
  }
  const connection = isolated ? undefined : JSON.parse(await readFile(join(process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA!, 'Ada'), 'connection.json'), 'utf8')) as { token: string; port: number };
  const api = async <T>(path: string, body?: unknown): Promise<T> => {
    if (models) {
      if (path === '') return models.state() as T;
      if (path === '/invoke') return await models.invoke(body) as T;
      if (path === '/cancel') { models.cancel(body as string); return undefined as T; }
      return await models.attempt(new URLSearchParams(path.split('?')[1]).get('id')!) as T;
    }
    if (!connection) throw new Error('No model connection.');
    const result = await fetch(`http://127.0.0.1:${connection.port}/v1/models${path}`, { method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    if(!result.ok) throw new Error(`Local model API returned HTTP ${result.status}.`); return result.json() as Promise<T>;
  };
  const state = await api<ModelState>('');
  const tools = new LocalTools(directory), taskId = randomUUID(), attemptId = randomUUID(), abort = new AbortController();
  const modelFlag = process.argv.indexOf('--model');
  const model = modelFlag < 0 ? state.configuration.selected : process.argv[modelFlag+1]!;
  let last: ModelAttempt | undefined;
  const inspector = new ImageInspector(persistence, directory, { state: () => state, invoke: request => api<ModelAttempt>('/invoke',request), attempt: async id => { last=await api<ModelAttempt>(`/attempt?id=${id}`); return last; } });
  const timeout = setTimeout(()=>{ abort.abort(); void api('/cancel',attemptId).catch(()=>{}); },180_000);
  const output = resolve('tmp/evaluations'); await mkdir(output,{recursive:true});
  const report: Record<string,unknown> = { version: 1, startedAt: new Date().toISOString(), model, taskId, attemptId, directory,
    code: execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(), expectation: {label:'ADA 7B',blueSquares:1,orangeCircles:1} };
  report.dirty=Boolean(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim());
  try {
    if(!inspector.available().some(route=>route.model===model)) throw new Error('The selected model is not an enabled vision route. No other route was selected.');
    const workspace=tools.workspace(taskId); await workspace.initialize(); const bytes=fixtureImage();
    await writeFile(await workspace.path('vision.png'),bytes); await writeFile(join(output,'vision-fixture.png'),bytes);
    report.imageHash=createHash('sha256').update(bytes).digest('hex'); report.questionHash=createHash('sha256').update(question).digest('hex');
    const imported=await tools.importImage(persistence,taskId,{path:'vision.png',purpose:'Synthetic image conformance fixture.'},abort.signal,async()=>true);
    const image=imported.value as {recordId:string;revisionId:string};
    const result=await inspector.inspect(taskId,attemptId,{...image,model,question},abort.signal,async()=>true);
    report.result=result;
    if(result.outcome!=='succeeded') throw new Error((result.value as {error?:string}).error ?? 'Image inference did not complete.');
    const answer=(result.value as {text:string}).text.replace(/^```(?:json)?\s*|\s*```$/g,'').trim();
    const value=JSON.parse(answer) as {label?:string;blueSquares?:number;orangeCircles?:number};
    report.pass=result.outcome==='succeeded' && value.label==='ADA 7B' && value.blueSquares===1 && value.orangeCircles===1;
  } catch(error) { report.pass=false; report.error=error instanceof Error?error.message:String(error); }
  finally {
    clearTimeout(timeout); if(abort.signal.aborted) await api('/cancel',attemptId).catch(()=>{});
    report.attempt=await api<ModelAttempt>(`/attempt?id=${attemptId}`).catch(()=>last);
    await tools.close(); await models?.close(); await persistence.close(); report.endedAt=new Date().toISOString();
    const path=join(output,`vision-${attemptId}.json`); await writeFile(path,JSON.stringify(report,null,2)); console.log(JSON.stringify({pass:report.pass,model,path,attemptId}));
    if(!report.pass) process.exitCode=1;
  }
}
void main().catch(error=>{ console.error(error instanceof Error?error.message:String(error)); process.exitCode=1; });
