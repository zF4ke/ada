import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { CodexClient } from '../apps/server/src/codex/client.ts';
import { CodexProposals } from '../apps/server/src/codex/proposal.ts';
import { NativeWebItems, NativeWebReleaseError, validateNativeWebGrant } from '../apps/server/src/codex/native-web.ts';
import { NativeWebTurns } from '../apps/server/src/codex/native-web-turns.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { CodexRoute } from '../apps/server/src/codex/route.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

const grant = () => ({ version: 1 as const, taskId: randomUUID(), taskRevision: 1, generation: randomUUID(), activationId: randomUUID(), operationId: randomUUID(), policy: 'codex-native-public-web-v1' as const });
const tool = { type: 'function' as const, function: { name: 'finish_task', description: 'Finish after checking the sources.', parameters: { type: 'object', properties: {}, additionalProperties: false } } };
async function fixture(coordinator = false, version = '0.165.0') {
  const directory = await mkdtemp(join(tmpdir(), 'Ada native web ')), file = join(directory, 'fake.cjs'), trace = join(directory, 'trace.jsonl');
  await writeFile(file, `const fs=require('node:fs'),rl=require('node:readline');let turn=0,email='fixture@example.invalid',quota=true;
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n'),reply=(m,result)=>send({id:m.id,result});
rl.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);fs.appendFileSync(${JSON.stringify(trace)},JSON.stringify(m)+'\\n');
if(m.method==='initialize')reply(m,{userAgent:'ada/${version} (fixture)'});
if(m.method==='account/read')reply(m,{account:{type:'chatgpt',email,planType:'plus'}});
if(m.method==='model/list')reply(m,{data:[{id:'gpt-6-astra'}]});
if(m.method==='account/rateLimits/read')reply(m,{rateLimits:{},ordinaryUsageAllowed:quota});
if(m.method==='config/read')reply(m,{config:{}});
if(m.method==='thread/start')reply(m,{thread:{id:'thread',ephemeral:true,path:null},model:'gpt-6-astra',modelProvider:'openai'});
if(m.method==='turn/start'){turn++;reply(m,{turn:{id:'turn-'+turn}});send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn-'+turn}}});
let args={};if(${coordinator}){const data=JSON.parse(m.params.input[0].text);const grant=data.messages.flatMap(message=>{try{return [JSON.parse(message.content).admittedNativePublicWeb]}catch{return []}}).find(Boolean);args={summary:'## Public result\\n\\nAção 日本語. Derived evidence, no original-body guarantee.',files:[],evidence:grant?[grant.operationId]:[],outcome:'completed'};}
send({id:100+turn,method:'item/tool/call',params:{threadId:'thread',turnId:'turn-'+turn,callId:'finish-'+turn,namespace:'ada',tool:'finish_task',arguments:args}});}
if(m.method==='fixture/release'){
send({method:'thread/tokenUsage/updated',params:{threadId:'thread',turnId:'turn-'+turn,tokenUsage:{modelContextWindow:64000,total:{inputTokens:10*turn,outputTokens:10*turn,totalTokens:20*turn}}}});
const item={id:'web-'+turn,type:'webSearch',query:'public fixture',action:{type:'search',queries:['public fixture']},results:[{type:'text_result',url:'https://example.org/source',title:'Fixture'}]};
send({method:'item/started',params:{threadId:'thread',turnId:'turn-'+turn,item:{...item,action:null,results:null}}});send({method:'item/completed',params:{threadId:'thread',turnId:'turn-'+turn,item}});send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn-'+turn,status:'completed'}}});reply(m,{});}
if(m.method==='fixture/account'){email='changed@example.invalid';reply(m,{});}
if(m.method==='fixture/quota'){quota=false;reply(m,{});}
if(m.method==='fixture/item'){send({method:m.params.method??'item/completed',params:{threadId:m.params.threadId??'thread',turnId:'turn-'+turn,item:m.params.item}});reply(m,{});}
if(m.method==='fixture/tool'){send({id:999,method:'item/tool/call',params:{threadId:'thread',turnId:'turn-'+turn,namespace:'outside',tool:'unexpected',callId:'unexpected',arguments:{}}});reply(m,{});}
if(m.method==='fixture/die'){reply(m,{});process.exit(0);}
if(m.method==='turn/interrupt'){reply(m,{});send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn-'+turn,status:'interrupted'}}});}
});process.stdin.on('end',()=>process.exit(0));`);
  execFileSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  const clients: CodexClient[] = []; let catalog = 'a'.repeat(64);
  const launch = async (_cwd?: string, signal?: AbortSignal) => {
    const client = new CodexClient({ executable: process.execPath, arguments: [file], cwd: directory }, undefined, { identity: () => 'a'.repeat(64), current: async () => catalog });
    clients.push(client); await client.initialize(signal); return client;
  };
  const adapter = new CodexProposals(directory, launch);
  return { directory, adapter, clients, launch, setCatalog(value: string) { catalog = value; }, async trace() {
    return (await readFile(trace, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  }, async close() { await adapter.close(); await Promise.all(clients.map(client => client.close())); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10 }); } };
}
async function collect(events: AsyncGenerator<ModelStreamEvent>) { const result: ModelStreamEvent[] = []; for await (const event of events) result.push(event); return result; }
async function until(check: () => Promise<boolean>) { const end = Date.now() + 3000; while (!await check()) { if (Date.now() > end) throw Error('Fixture did not reach its boundary.'); await new Promise(resolve => setTimeout(resolve, 5)); } }
const request = (admission: ReturnType<typeof grant>) => ({ sessionId: admission.taskId, model: 'gpt-6-astra', effort: 'low' as const, messages: [{ role: 'user' as const, content: 'Synthetic public research.' }], tools: [tool], toolChoice: 'required' as const, nativePublicWeb: admission });

test('native web retains an Ada proposal until a delayed sibling and the physical turn complete', { timeout: 6000 }, async () => {
  const f = await fixture(), admission = grant(); let published = false;
  try {
    const pending = collect(f.adapter.chat(request(admission), new AbortController().signal)).then(events => { published = true; return events; });
    await until(async () => (await f.trace()).some(item => item.method === 'turn/start')); await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(published, false, 'An Ada proposal cannot release the model operation before its native sibling starts.');
    await f.clients[0]!.request('fixture/release'); const events = await pending;
    assert.deepEqual(events.find(event => event.kind === 'result')?.tools.map(item => item.name), ['finish_task']);
    assert.equal((await f.trace()).find(item => item.method === 'thread/start').params.config.web_search, 'live');
    const ack = JSON.parse((await f.trace()).find(item => item.id === 101 && item.result).result.contentItems[0].text);
    assert.equal(ack.executed, false); assert.equal(ack.turnComplete, undefined);
  } finally { await f.close(); }
});

test('native web reuses the selected thread with canonical Unicode receipts and a fresh cancellation signal', { timeout: 6000 }, async () => {
  const f = await fixture(), admission = grant(), firstSignal = new AbortController();
  try {
    const first = collect(f.adapter.chat(request(admission), firstSignal.signal));
    await until(async () => (await f.trace()).some(item => item.method === 'turn/start')); await f.clients[0]!.request('fixture/release');
    const result = (await first).find(event => event.kind === 'result')!; firstSignal.abort();
    const secondRequest = { ...request(admission), nativePublicWeb: { ...admission, operationId: randomUUID(), taskRevision: 2 }, messages: [...request(admission).messages,
      { role: 'assistant' as const, content: null, tool_calls: result.tools.map(item => ({ id: item.id, type: 'function' as const, function: { name: item.name, arguments: '{}' } })) },
      { role: 'tool' as const, tool_call_id: result.tools[0]!.id, content: JSON.stringify({ operationId: randomUUID(), outcome: 'succeeded', result: { text: 'Original receipt: ação 日本語. Evidence remains derived.' } }) }] };
    const second = collect(f.adapter.chat(secondRequest, new AbortController().signal));
    await until(async () => (await f.trace()).filter(item => item.method === 'turn/start').length === 2); await f.clients[0]!.request('fixture/release');
    const events = await second;
    assert.equal(events.find(event => event.kind === 'result')?.tools[0]?.id, 'finish-2'); assert.equal(f.clients.length, 1);
    assert.match((await f.trace()).filter(item => item.method === 'turn/start')[1].params.input[0].text, /ação 日本語/);
    const evidence = events.filter(event => event.kind === 'native-public-web').at(-1)!;
    assert.equal(evidence.evidence.turnCompleted, true); assert.equal(evidence.evidence.observations.length, 1); assert.equal(evidence.evidence.observations[0]!.id, 'web-2');
  } finally { await f.close(); }
});

for (const change of ['account', 'catalog'] as const) test(`native web rejects ${change} changes before publishing proposals`, { timeout: 6000 }, async () => {
  const f = await fixture(); try {
    const pending = collect(f.adapter.chat(request(grant()), new AbortController().signal)), rejected = assert.rejects(pending, /account|catalog|route|observations/i);
    await until(async () => (await f.trace()).some(item => item.method === 'turn/start'));
    if (change === 'account') await f.clients[0]!.request('fixture/account'); else f.setCatalog('b'.repeat(64));
    await f.clients[0]!.request('fixture/release'); await rejected; assert.equal(await f.clients[0]!.confirmReleased(), true);
  } finally { await f.close(); }
});
test('native web keeps a completed result when that read exhausts allowance', { timeout: 6000 }, async () => {
  const f = await fixture(); try {
    const pending = collect(f.adapter.chat(request(grant()), new AbortController().signal));
    await until(async () => (await f.trace()).some(item => item.method === 'turn/start'));
    await f.clients[0]!.request('fixture/quota'); await f.clients[0]!.request('fixture/release'); assert.equal((await pending).at(-1)?.kind, 'result');
  } finally { await f.close(); }
});
for (const stop of ['owner', 'deadline'] as const) test(`native web ${stop} cancellation releases pending work without a proposal result`, { timeout: 6000 }, async () => {
  const f = await fixture(), owner = new AbortController(), deadline = new AbortController(), turns = new NativeWebTurns(f.directory, f.launch, undefined, () => deadline.signal);
  try {
    const pending = collect(turns.chat(request(grant()), owner.signal)), rejected = assert.rejects(pending);
    await until(async () => (await f.trace()).some(item => item.method === 'turn/start')); (stop === 'owner' ? owner : deadline).abort(new Error(stop));
    await rejected; assert.equal(await f.clients[0]!.confirmReleased(), true);
  } finally { await turns.close(); await f.close(); }
});
test('native web rejects unexpected native execution items and oversized observations', { timeout: 6000 }, async t => {
  for (const item of [{ type: 'commandExecution', id: 'unexpected' }, { type: 'webSearch', id: 'large', query: 'public', action: { type: 'search', query: 'public' }, results: [{ text: 'x'.repeat(600_000) }] }]) await t.test(String(item.type), async () => {
    const f = await fixture(); try {
      const pending = collect(f.adapter.chat(request(grant()), new AbortController().signal)), rejected = assert.rejects(pending);
      await until(async () => (await f.trace()).some(frame => frame.method === 'turn/start')); await f.clients[0]!.request('fixture/item', { item }).catch(() => {}); await rejected;
      assert.equal(await f.clients[0]!.confirmReleased(), true);
    } finally { await f.close(); }
  });
});
test('native web metadata rejects foreign identities, changed duplicate results and malformed grants', () => {
  const observations = new NativeWebItems(), item = { id: 'web', type: 'webSearch', query: 'public', action: { type: 'search', query: 'public' }, results: [] }, params = { threadId: 'thread', turnId: 'turn', item };
  assert.throws(() => observations.accept('item/completed', { ...params, threadId: 'other' }, 'thread', 'turn'));
  observations.accept('item/completed', params, 'thread', 'turn'); observations.accept('item/completed', params, 'thread', 'turn'); assert.equal(observations.snapshot().length, 1);
  assert.throws(() => observations.accept('item/completed', { ...params, item: { ...item, results: [1] } }, 'thread', 'turn')); assert.throws(() => validateNativeWebGrant({ ...grant(), taskId: 'other' }));
});
test('native web uncertain release remains distinct and prevents replay', { timeout: 6000 }, async () => {
  const f = await fixture(), admission = grant(), abort = new AbortController(); let confirm: (() => Promise<boolean>) | undefined;
  try {
    const pending = collect(f.adapter.chat(request(admission), abort.signal)), rejected = assert.rejects(pending, NativeWebReleaseError);
    await until(async () => (await f.trace()).some(frame => frame.method === 'turn/start'));
    confirm = f.clients[0]!.confirmReleased.bind(f.clients[0]!); f.clients[0]!.confirmReleased = async () => false; abort.abort(); await rejected;
    await assert.rejects(() => collect(f.adapter.chat(request(admission), new AbortController().signal)), NativeWebReleaseError); assert.equal(f.clients.length, 1);
  } finally { if (confirm) f.clients[0]!.confirmReleased = confirm; await f.close(); }
});

test('native web refuses unqualified executable versions before starting a turn', { timeout: 6000 }, async () => {
  const f = await fixture(false, '0.166.0');
  try { await assert.rejects(() => collect(f.adapter.chat(request(grant()), new AbortController().signal)), /not qualified/); assert.equal((await f.trace()).some(frame => frame.method === 'turn/start'), false); assert.equal(await f.clients[0]!.confirmReleased(), true); }
  finally { await f.close(); }
});

test('native web closes on an unexpected native request namespace without publishing the existing Ada proposal', { timeout: 6000 }, async () => {
  const f = await fixture();
  try {
    const pending = collect(f.adapter.chat(request(grant()), new AbortController().signal)), rejected = assert.rejects(pending);
    await until(async () => (await f.trace()).some(frame => frame.method === 'turn/start')); await f.clients[0]!.request('fixture/tool').catch(() => {}); await rejected;
    assert.equal(await f.clients[0]!.confirmReleased(), true);
  } finally { await f.close(); }
});

test('Codex initialization cancellation interrupts a held RPC instead of waiting for its request timeout', { timeout: 4000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada web held initialization ')), file = join(directory, 'held.cjs');
  await writeFile(file, "process.stdin.resume();process.stdin.on('data',()=>{});process.stdin.on('end',()=>process.exit(0));");
  const client = new CodexClient({ executable: process.execPath, arguments: [file], cwd: directory }), abort = new AbortController();
  try { const started = Date.now(), pending = client.initialize(abort.signal), rejected = assert.rejects(pending, /cancelled/); await new Promise(resolve => setTimeout(resolve, 20)); abort.abort(); await rejected; assert.ok(Date.now() - started < 1000); }
  finally { await client.close(); assert.equal(await client.confirmReleased(), true); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10 }); }
});

test('native web process loss releases the cache and returns a retryable connection failure', { timeout: 6000 }, async () => {
  const f = await fixture();
  try {
    const pending = collect(f.adapter.chat(request(grant()), new AbortController().signal));
    const rejected = assert.rejects(pending, (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 'codex_disconnected'));
    await until(async () => (await f.trace()).some(frame => frame.method === 'turn/start')); await f.clients[0]!.request('fixture/die').catch(() => {}); await rejected;
    assert.equal(await f.clients[0]!.confirmReleased(), true);
  } finally { await f.close(); }
});

for (const admitted of [false, true]) test(`model service ${admitted ? 'admits trusted' : 'ignores model-shaped forged'} native web authority and keeps native bodies ephemeral`, { timeout: 6000 }, async () => {
  const f = await fixture(), persistence = new Persistence(join(f.directory, 'ada.sqlite')), admission = grant(); let current = true;
  await persistence.ready; await persistence.saveModelConfiguration({ version: 1, selected: 'codex/gpt-6-astra', routes: [{ model: 'codex/gpt-6-astra', providers: ['codex'], charging: 'subscription', effort: 'low', nativeWeb: true }], embedding: null });
  const route = new CodexRoute(f.directory, f.launch), service = new ModelService(persistence, f.directory, undefined, undefined, undefined, undefined, undefined, undefined, route);
  try {
    await service.initialize(false); const id = randomUUID();
    await service.invoke({ ...request(admission), id, model: 'codex/gpt-6-astra' }, new AbortController().signal, admitted ? { grant: admission, authorize: async () => { if (!current) throw Error('Selected context changed.'); } } : undefined);
    await until(async () => (await f.trace()).some(item => item.method === 'turn/start'));
    assert.equal((await f.trace()).find(item => item.method === 'thread/start').params.config.web_search, admitted ? 'live' : 'disabled');
    if (admitted) await f.clients.at(-1)!.request('fixture/release'); await service.settle(id);
    const response = (await service.attempt(id))!, persisted = (await persistence.modelAttempt(id))!; assert.equal(response.status, 'complete');
    if (admitted) {
      assert.equal(response.nativePublicWeb?.observations.length, 1); assert.equal(route.contextWindow('codex/gpt-6-astra'), 64000);
      assert.equal(persisted.nativePublicWeb?.observations.length, 0); assert.equal(persisted.nativePublicWeb?.observationCount, 1); assert.equal(persisted.text, ''); assert.equal(persisted.continuation, undefined); assert.equal(persisted.tools, undefined);
      current = false; assert.equal((await service.attempt(id))!.nativePublicWeb?.observations.length, 0);
    } else assert.equal(response.nativePublicWeb, undefined);
    service.releaseNativeResult(id);
  } finally { await service.close(); await persistence.close(); await f.close(); }
});

test('coordinator admits native reads before generation and delivers verified Markdown without a helper task', { timeout: 8000 }, async () => {
  const f = await fixture(true), persistence = new Persistence(join(f.directory, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ version: 1, selected: 'codex/gpt-6-astra', routes: [{ model: 'codex/gpt-6-astra', providers: ['codex'], charging: 'subscription', effort: 'low', nativeWeb: true }], embedding: null });
  const route = new CodexRoute(f.directory, f.launch), service = new ModelService(persistence, f.directory, undefined, undefined, undefined, undefined, undefined, undefined, route);
  const tools = new LocalTools(f.directory, new WindowsProcess(join(f.directory, 'AdaJob.exe'))), work = new WorkCoordinator(persistence, service, tools), faults: unknown[] = []; work.on('fault', error => faults.push(error));
  try {
    await service.initialize(false); await work.initialize(); const taskId = randomUUID();
    await work.command({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Answer this public synthetic question.', model: 'codex/gpt-6-astra' });
    await until(async () => (await f.trace()).some(item => item.method === 'turn/start'));
    const before = (await persistence.work('attempts', taskId)).filter(item => item.adapter === 'model'); assert.equal(before.length, 1); assert.equal(before[0]!.outcome, 'pending'); assert.equal(before[0]!.released, false);
    const grant = (before[0]!.request as { nativePublicWeb: { operationId: string; taskId: string } }).nativePublicWeb; assert.equal(grant.operationId, before[0]!.operationId); assert.equal(grant.taskId, taskId);
    await f.clients.at(-1)!.request('fixture/release'); await until(async () => (await persistence.work('task', taskId))?.status === 'completed');
    const task = (await persistence.work('task', taskId))!, attempts = await persistence.work('attempts', taskId); assert.deepEqual(attempts.map(item => item.adapter), ['model', 'finish_task']);
    assert.equal((attempts[0]!.result as ModelAttempt).nativePublicWeb?.observations.length, 1);
    const finish = attempts[1]!.request as { summary: string; evidence: string[] }; assert.deepEqual(finish.evidence, [attempts[0]!.operationId]); assert.equal(finish.summary, '## Public result\n\nAção 日本語. Derived evidence, no original-body guarantee.');
    assert.equal((task.continuation as { result: { summary: string } }).result.summary, finish.summary); assert.deepEqual(faults, []);
  } finally { await work.close(); await service.close(); await persistence.close(); await f.close(); }
});
