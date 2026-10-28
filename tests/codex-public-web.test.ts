import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { once } from 'node:events';
import { CodexClient } from '../apps/server/src/codex/client.ts';
import { CodexPublicWeb, CodexPublicWebError, CodexPublicWebReleaseError, publicWebCodexVersion, type ResearchWebRoute } from '../apps/server/src/codex/public-web.ts';
import { OwnedStdio } from '../apps/server/src/work/owned-stdio.ts';
import type { PublicResolver } from '../apps/server/src/work/public-reader.ts';

const route: ResearchWebRoute = { model: 'fixture-sol', effort: 'low', serviceTier: 'default' };
async function fixture(options: { mode?: string; version?: string; catalogChanges?: boolean; deadlineMs?: number; launchDelayMs?: number; releaseUncertain?: boolean; closeFails?: boolean; closeHangs?: boolean; resolver?: PublicResolver } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada public web test ')), trace = join(directory, 'trace.jsonl');
  let client: CodexClient | undefined, actualClose: (() => Promise<void>) | undefined, catalogChecks = 0;
  let started!: () => void;
  const turnStarted = new Promise<void>(resolve => { started = resolve; });
  const launch = async (cwd: string, model: string, signal: AbortSignal) => {
    assert.equal(model, route.model);
    const file = join(cwd, 'fake.cjs');
    await writeFile(file, `const readline=require('node:readline'),fs=require('node:fs');const opt=${JSON.stringify(options)},trace=${JSON.stringify(trace)};
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n'),reply=(m,result)=>send({id:m.id,result}),note=(method,params)=>send({method,params}),threadId='thread',turnId='turn';let accounts=0,quotas=0,models=0;
const item=(value)=>note('item/completed',{threadId,turnId,item:value});
const web={type:'webSearch',id:'web',query:'synthetic public question',action:{type:'search',query:'synthetic public question'},results:[{type:'search_result',title:'Original paper',url:'https://publisher.org/paper'}]};
const complete=()=>{if(opt.mode==='disconnect'){process.exit(0);return;}if(opt.mode==='hold')return;
item(opt.mode==='unsupported'?{type:'fileChange',id:'unexpected'}:opt.mode==='large-metadata'?{...web,action:{content:'x'.repeat(100000)},results:[{text:'y'.repeat(100000)}]}:opt.mode==='null-results'?{...web,results:null}:web);
if(opt.mode==='duplicate')item(web);if(opt.mode==='conflict')item({...web,query:'changed'});
if(opt.mode==='unknown-request')send({id:71,method:'item/tool/call',params:{threadId,turnId,namespace:'functions',tool:'apply_patch',callId:'unoffered',arguments:{}}});
item({type:'agentMessage',id:'answer',text:opt.mode==='large-answer'?'x'.repeat(33000):'A bounded derived report with a primary link.'});
note('thread/tokenUsage/updated',{threadId,tokenUsage:{total:{inputTokens:120,outputTokens:30,totalTokens:150}}});
note('turn/completed',{threadId,turn:{id:turnId,status:opt.mode==='failed'?'failed':'completed'}});};
readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);fs.appendFileSync(trace,JSON.stringify(m)+'\\n');
if(m.method==='initialize'&&opt.mode!=='held-initialize')reply(m,{userAgent:'ada/'+(opt.version??'0.164.0')+' (Windows; x86_64) test (ada; 0.16.19)'});
if(m.method==='account/read'){accounts++;reply(m,{account:{type:'chatgpt',email:opt.mode==='changed-account'&&accounts>=3?'other@example.org':'fixture@example.org'}});}
if(m.method==='model/list'){models++;reply(m,{data:opt.mode==='changed-model'&&models>1?[]:[{id:'fixture-sol'}]});}
if(m.method==='account/rateLimits/read'){quotas++;reply(m,{rateLimits:{},ordinaryUsageAllowed:opt.mode!=='quota'&&!(opt.mode==='quota-after-completion'&&quotas>1)});}
if(m.method==='config/read')reply(m,{config:{mcp_servers:{inherited:{enabled:true}}}});
if(m.method==='thread/start')reply(m,{thread:{id:threadId,ephemeral:true,path:null},model:'fixture-sol',modelProvider:'openai',instructionSources:opt.mode==='instructions'?['C:/unexpected/AGENTS.md']:[]});
if(m.method==='turn/start'){note('turn/started',{threadId,turn:{id:turnId}});if(opt.mode==='early')complete();reply(m,{turn:{id:turnId}});if(opt.mode!=='early')setTimeout(complete,5);}
if(m.method==='turn/interrupt'){reply(m,{});note('turn/completed',{threadId,turn:{id:turnId,status:'interrupted'}});}
});process.stdin.on('end',()=>process.exit(0));`);
    client = new CodexClient({ executable: process.execPath, arguments: [file], cwd }, undefined, { identity: 'a'.repeat(64), async current() { return !options.catalogChanges || ++catalogChecks === 1; } });
    client.on('notification', (method: string) => { if (method === 'turn/started') started(); });
    try { await client.initialize(signal); } catch (error) { await client.close(); throw error; }
    actualClose = client.close.bind(client);
    if (options.releaseUncertain) { client.released = () => false; client.confirmReleased = async () => false; }
    if (options.closeFails) { const close = client.close.bind(client); client.close = async () => { await close(); throw new Error('Synthetic close failure'); }; client.confirmReleased = async () => false; }
    if (options.closeHangs) { client.close = () => new Promise(() => {}); client.confirmReleased = async () => false; }
    if (options.launchDelayMs) await new Promise(resolve => setTimeout(resolve, options.launchDelayMs));
    return client;
  };
  const backend = new CodexPublicWeb(directory, launch, options.deadlineMs ?? 2000, options.resolver ?? (async () => ['8.8.8.8']));
  return { backend, directory, turnStarted, client: () => client,
    async trace() { return (await readFile(trace, 'utf8')).trim().split('\n').map(line => JSON.parse(line)); },
    async clean() { if (actualClose) await actualClose().catch(() => {}); else await client?.close().catch(() => {}); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada public web test ')); await rm(directory, { recursive: true, force: true }); },
  };
}

test('public research uses the selected route, denies inherited effects and returns derived observations', async () => {
  const f = await fixture();
  try {
    const result = await f.backend.run(route, { question: 'Compare public findings.', urls: ['https://publisher.org/paper'] }, new AbortController().signal);
    assert.equal(result.kind, 'derived_public_web_research'); assert.equal(result.status, 'completed');
    assert.equal(result.model, route.model); assert.equal(result.effort, route.effort); assert.equal(result.serviceTier, 'default');
    assert.equal(result.usage.inputTokens, 120); assert.equal(result.usage.cost, null); assert.equal(result.usage.billing, 'subscription');
    assert.match(result.binding.accountIdentity, /^[a-f0-9]{64}$/); assert.equal(result.binding.catalogIdentity, 'a'.repeat(64));
    assert.deepEqual(result.sources, [{ url: 'https://publisher.org/paper', title: 'Original paper' }]);
    assert.match(result.qualifications.join(' '), /not an original publisher body/); assert.equal(result.truncated, false);
    const trace = await f.trace(), opened = trace.find(m => m.method === 'thread/start').params, turn = trace.find(m => m.method === 'turn/start').params;
    assert.deepEqual(opened.dynamicTools, []); assert.equal(opened.config['features.shell_tool'], false); assert.equal(opened.config['features.apps'], false);
    assert.equal(opened.config['mcp_servers.inherited.enabled'], false); assert.equal(opened.config.web_search, 'live');
    assert.equal(opened.config['features.code_mode'].enabled, false); assert.equal(opened.config['agents.enabled'], false);
    assert.equal(turn.model, route.model); assert.equal(turn.effort, 'low'); assert.equal(turn.serviceTierForTurn, 'default');
    assert.deepEqual(JSON.parse(turn.input[0].text), { question: 'Compare public findings.', urls: ['https://publisher.org/paper'] });
    assert.ok(f.client()?.released()); assert.deepEqual((await readdir(f.directory)).filter(name => name.startsWith('public-web-')), []);
  } finally { await f.clean(); }
});

for (const [name, options, pattern] of [
  ['unqualified executable', { version: '0.166.0' }, /not been qualified/],
  ['quota refusal', { mode: 'quota' }, /unavailable|quota/],
  ['unexpected instructions', { mode: 'instructions' }, /Unexpected instructions/],
  ['unsupported native item', { mode: 'unsupported' }, /unsupported native item/],
  ['unknown client namespace', { mode: 'unknown-request' }, /unsupported client-side tool/],
  ['changed native identity', { mode: 'conflict' }, /changed its identity/],
  ['oversized answer', { mode: 'large-answer' }, /answer limit/],
  ['changed catalog', { catalogChanges: true }, /account or catalog changed/],
  ['changed account', { mode: 'changed-account' }, /account or catalog changed/],
  ['changed model availability', { mode: 'changed-model' }, /route changed/],
  ['failed turn', { mode: 'failed' }, /did not complete/],
  ['lost process', { mode: 'disconnect' }, /disconnected/],
] as const) test(`public research rejects ${name} without successful publication`, async () => {
  const f = await fixture(options);
  try { await assert.rejects(f.backend.run(route, { question: 'Synthetic public question' }, new AbortController().signal), pattern); assert.ok(f.client()?.released()); }
  finally { await f.clean(); }
});

test('public research identifies the qualified Codex version rather than the client application version', () => {
  assert.equal(publicWebCodexVersion('ada/0.165.0 (Windows; x86_64) dumb (ada; 0.16.19)'), '0.165.0');
  assert.equal(publicWebCodexVersion('ada/0.164.0 (Windows; x86_64) dumb (ada; 0.16.19)'), '0.164.0');
  for (const agent of ['other/0.165.0 (ada; 0.16.19)', 'ada/0.166.0 (ada; 0.165.0)', 'ada/0.165.0-alpha.1 (ada; 0.16.19)']) assert.throws(() => publicWebCodexVersion(agent), /not been qualified/);
});

test('public research returns its completed report when the authorized turn exhausts remaining quota', async () => {
  const f = await fixture({ mode: 'quota-after-completion', version: '0.165.0' });
  try {
    const result = await f.backend.run(route, { question: 'Synthetic public question' }, new AbortController().signal);
    assert.equal(result.status, 'completed'); assert.equal(result.usage.inputTokens, 120); assert.equal(result.usage.outputTokens, 30);
    assert.equal(result.binding.codexVersion, '0.165.0');
    assert.match(result.qualifications.join(' '), /exhausted allowance after this completed read/);
  } finally { await f.clean(); }
});

for (const mode of ['early', 'duplicate', 'large-metadata', 'null-results']) test(`public research preserves bounded protocol semantics for ${mode}`, async () => {
  const f = await fixture({ mode });
  try {
    const result = await f.backend.run(route, { question: 'Synthetic public question' }, new AbortController().signal);
    assert.equal(result.observations.length, 1);
    if (mode === 'large-metadata') { assert.equal(result.truncated, true); assert.equal(result.observations[0]!.truncated, true); assert.equal(result.observations[0]!.results, null); assert.ok(Buffer.byteLength(JSON.stringify(result)) < 8000); }
    if (mode === 'null-results') { assert.equal(result.observations[0]!.results, null); assert.equal(result.truncated, false); }
  } finally { await f.clean(); }
});

for (const useDeadline of [false, true]) test(`public research ${useDeadline ? 'deadline' : 'owner stop'} interrupts and releases pending work`, { timeout: 10_000 }, async context => {
  if (useDeadline) context.mock.timers.enable({ apis: ['setTimeout'] });
  const f = await fixture({ mode: 'hold', deadlineMs: 2000 }), abort = new AbortController();
  try {
    const running = f.backend.run(route, { question: 'Synthetic public question' }, abort.signal);
    const rejected = assert.rejects(running, useDeadline ? /time limit/ : /Owner stopped/);
    await f.turnStarted;
    if (useDeadline) context.mock.timers.tick(2000);
    else abort.abort(new Error('Owner stopped research.'));
    await rejected;
    assert.ok(f.client()?.released()); assert.ok((await f.trace()).some(m => m.method === 'turn/interrupt'));
  } finally { await f.clean(); }
});

test('public research rejects private URLs and cancelled input before a native process starts', async () => {
  const f = await fixture();
  try {
    for (const url of ['http://127.0.0.1/x', 'https://private.local/x', 'file:///secret', 'https://u:p@publisher.org/x', 'https://publisher.org/x?token=private']) await assert.rejects(f.backend.run(route, { question: 'Public question', urls: [url] }, new AbortController().signal), /public HTTPS/);
    const stop = new AbortController(); stop.abort(); await assert.rejects(f.backend.run(route, { question: 'Public question' }, stop.signal));
    assert.equal(f.client(), undefined);
  } finally { await f.clean(); }
});

for (const placement of ['urls', 'question'] as const) test(`public research rejects private and mixed DNS in ${placement} before native launch`, async () => {
  for (const addresses of [['10.0.0.2'], ['8.8.8.8', '10.0.0.2']]) {
    const f = await fixture({ resolver: async () => addresses });
    try {
      const url = 'https://private-dns.publisher.org/paper';
      const request = placement === 'urls' ? { question: 'Read public evidence.', urls: [url] } : { question: `Read ${url}.` };
      await assert.rejects(f.backend.run(route, request, new AbortController().signal), /public addresses/);
      assert.equal(f.client(), undefined); assert.deepEqual(await readdir(f.directory), []);
    } finally { await f.clean(); }
  }
});

test('public research validates public URL literals without changing the research question', async () => {
  const hosts: string[] = [], f = await fixture({ resolver: async host => { hosts.push(host); return ['8.8.8.8', '2606:4700:4700::1111']; } });
  const question = 'Compare [this paper](https://publisher.org/paper) with https://other-publisher.org/paper.';
  try {
    await f.backend.run(route, { question }, new AbortController().signal);
    assert.deepEqual(hosts.sort(), ['other-publisher.org', 'publisher.org']);
    const turn = (await f.trace()).find(message => message.method === 'turn/start');
    assert.deepEqual(JSON.parse(turn.params.input[0].text), { question });
  } finally { await f.clean(); }
});

test('public research rejects unsupported URL literals in its question before native launch', async () => {
  const f = await fixture();
  try {
    for (const url of ['file:///private/file', 'file:/private/file', 'ftp://publisher.org/file', 'javascript:alert(1)', 'data:text/plain,private', 'mailto:private@publisher.org', 'https://user:password@publisher.org/file', 'https://127.0.0.1/file']) {
      await assert.rejects(f.backend.run(route, { question: `Read ${url}` }, new AbortController().signal), /public HTTPS/);
      assert.equal(f.client(), undefined);
    }
  } finally { await f.clean(); }
});

for (const deadline of [false, true]) test(`public research ${deadline ? 'bounds' : 'cancels'} DNS lookup without creating a native workspace`, async () => {
  let entered!: () => void; const resolving = new Promise<void>(resolve => { entered = resolve; });
  const f = await fixture({ deadlineMs: deadline ? 30 : 2000, resolver: async () => { entered(); return new Promise<string[]>(() => {}); } }), stop = new AbortController();
  try {
    const reading = f.backend.run(route, { question: 'Read public evidence.', urls: ['https://publisher.org/paper'] }, stop.signal);
    const rejected = assert.rejects(reading); await resolving;
    if (!deadline) stop.abort(new Error('Owner stopped during DNS.'));
    await rejected; assert.equal(f.client(), undefined); assert.deepEqual(await readdir(f.directory), []);
  } finally { await f.clean(); }
});

test('public research releases a client that finishes launch after its deadline', async () => {
  const f = await fixture({ launchDelayMs: 80, deadlineMs: 30 });
  try {
    await assert.rejects(f.backend.run(route, { question: 'Synthetic public question' }, new AbortController().signal), /time limit/);
    assert.ok(f.client()?.released());
    assert.equal((await f.trace()).some(message => message.method === 'turn/start'), false);
  } finally { await f.clean(); }
});

test('public research cancelled during workspace preparation never launches Codex', async () => {
  const f = await fixture(), stop = new AbortController();
  try {
    const running = f.backend.run(route, { question: 'Synthetic public question' }, stop.signal);
    stop.abort(); await assert.rejects(running); assert.equal(f.client(), undefined);
    assert.deepEqual(await readdir(f.directory), []);
  } finally { await f.clean(); }
});

for (const useDeadline of [false, true]) test(`public research ${useDeadline ? 'deadline' : 'owner stop'} cancels a held initialization RPC without waiting for its timeout`, async () => {
  const f = await fixture({ mode: 'held-initialize', deadlineMs: useDeadline ? 100 : 2000 }), stop = new AbortController(), started = Date.now();
  try {
    const running = f.backend.run(route, { question: 'Synthetic public question' }, stop.signal);
    if (!useDeadline) setTimeout(() => stop.abort(new Error('Owner stopped initialization.')), 100);
    await assert.rejects(running, /cancelled|stopped|time limit/);
    assert.ok(Date.now() - started < 1000); assert.ok(f.client()?.released());
    assert.equal((await f.trace()).some(message => message.method === 'turn/start'), false);
  } finally { await f.clean(); }
});

for (const closeFails of [false, true]) test(`public research preserves uncertain ownership when ${closeFails ? 'closing fails' : 'release is not confirmed'}`, async () => {
  const f = await fixture({ releaseUncertain: !closeFails, closeFails });
  try {
    await assert.rejects(f.backend.run(route, { question: 'Synthetic public question' }, new AbortController().signal), error => {
      assert.ok(error instanceof CodexPublicWebReleaseError); assert.equal(error.released, false);
      assert.equal(error.diagnostic.workspaceRetained, true); assert.equal(error.diagnostic.processReleaseConfirmed, false);
      assert.match(error.diagnostic.workspaceName ?? '', /^public-web-/);
      assert.equal(error.usage.inputTokens, 120); assert.equal(error.usage.cost, null);
      assert.equal('answer' in error, false); return true;
    });
    assert.equal((await readdir(f.directory)).filter(name => name.startsWith('public-web-')).length, 1);
  } finally { await f.clean(); }
});

test('a failed native turn preserves observed subscription usage without exposing a partial report', async () => {
  const f = await fixture({ mode: 'failed' });
  try {
    await assert.rejects(f.backend.run(route, { question: 'Synthetic public question' }, new AbortController().signal), error => {
      assert.ok(error instanceof CodexPublicWebError); assert.equal(error instanceof CodexPublicWebReleaseError, false);
      assert.equal(error.usage.inputTokens, 120); assert.equal(error.usage.outputTokens, 30); assert.equal(error.usage.cost, null);
      assert.equal('answer' in error, false); return true;
    });
  } finally { await f.clean(); }
});

test('a stalled teardown is bounded and retains uncertain ownership', { timeout: 10000 }, async () => {
  const f = await fixture({ closeHangs: true }), started = Date.now();
  try {
    await assert.rejects(f.backend.run(route, { question: 'Synthetic public question' }, new AbortController().signal), CodexPublicWebReleaseError);
    assert.ok(Date.now() - started < 8000);
    assert.equal((await readdir(f.directory)).filter(name => name.startsWith('public-web-')).length, 1);
  } finally { await f.clean(); }
});

test('an owned helper killed without a final receipt confirms release through its named job', { timeout: 10000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada public web test '));
  const owned = new OwnedStdio({ executable: process.execPath, arguments: ['-e', 'process.stdout.write("ready");setInterval(()=>{},1000);'], cwd: directory }, resolve('dist/server/AdaJob.exe'));
  const closed = once(owned, 'close');
  try {
    await once(owned.stdout, 'data'); owned.kill(); await closed;
    assert.equal(owned.released(), false);
    assert.equal(await owned.confirmReleased(), true);
  } finally {
    owned.kill(); await closed;
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada public web test '));
    await rm(directory, { recursive: true, force: true });
  }
});
