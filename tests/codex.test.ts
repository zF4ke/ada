import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { CodexClient, CodexRpcError, record } from '../apps/server/src/codex/client.ts';
import { discoverCodex } from '../apps/server/src/codex/discovery.ts';
import { CodexSession } from '../apps/server/src/codex/session.ts';

async function fixture(body: string) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada Codex protocol ')), path = join(directory, 'server.cjs');
  await writeFile(path, `const readline=require('node:readline');
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');
const reply=(m,result)=>send({id:m.id,result});
readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line); ${body}});
process.stdin.on('end',()=>process.exit(0));`);
  const client = new CodexClient({ executable: process.execPath, arguments: [path], cwd: directory });
  return { directory, client, async close() {
    await client.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada Codex protocol '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

test('Codex transport correlates concurrent responses and rejects errors and stale timed-out responses', async () => {
  const f = await fixture(`if(m.method==='initialize') reply(m,{});
if(m.method==='echo') setTimeout(()=>reply(m,m.params),m.params.delay);
if(m.method==='fail') send({id:m.id,error:{code:-32602,message:'invalid fixture request'}});`);
  try {
    await f.client.initialize();
    const [first, second] = await Promise.all([f.client.request('echo', { value: 'one', delay: 30 }), f.client.request('echo', { value: 'two', delay: 1 })]);
    assert.equal(record(first).value, 'one'); assert.equal(record(second).value, 'two');
    await assert.rejects(f.client.request('fail'), (error: unknown) => error instanceof CodexRpcError && error.code === -32602);
    await assert.rejects(f.client.request('echo', { value: 'late', delay: 30 }, { timeoutMs: 1 }), /outcome may be unknown/);
    assert.equal(record(await f.client.request('echo', { value: 'current', delay: 50 })).value, 'current');
  } finally { await f.close(); }
});

test('Codex subscription discovery refuses an API account without probing or spending on a fallback', async () => {
  const methods: string[] = [];
  const result = await discoverCodex({ request: async method => { methods.push(method); return { account: { type: 'apiKey' } }; } });
  assert.equal(result.account, 'unavailable'); assert.equal(result.listed, false);
  assert.deepEqual(methods, ['account/read']);
});

test('discovery preserves exact model identity, deduplicates pages and keeps missing quota unknown', async () => {
  const result = await discoverCodex({ request: async (method, params) => {
    if (method === 'account/read') return { account: { type: 'chatgpt', email: 'not-retained@example.test', planType: 'fixture' } };
    if (method === 'account/rateLimits/read') throw new Error('unavailable');
    return params?.cursor ? { data: [{ id: 'alias', model: 'gpt-6-astra' }], nextCursor: null } : { data: [{ id: 'gpt-6-astra' }], nextCursor: 'next' };
  } });
  assert.equal(result.listed, true); assert.equal(result.models.length, 1); assert.equal(result.inferenceVerified, false);
  assert.equal(result.quota.ordinaryUsageAllowed, null); assert.ok(!JSON.stringify(result).includes('not-retained'));
});

test('Codex session validates tool calls, deduplicates call identity and handles completion before start response', async () => {
  const f = await fixture(`
if(m.method==='initialize') reply(m,{});
if(m.method==='account/read') reply(m,{account:{type:'chatgpt'}});
if(m.method==='model/list') reply(m,{data:[{id:'gpt-6-astra'}]});
if(m.method==='account/rateLimits/read') reply(m,{rateLimits:{},ordinaryUsageAllowed:true});
if(m.method==='config/read') reply(m,{config:{mcp_servers:{fixture:{command:'unused'}}}});
if(m.method==='thread/start') {
 if(m.params.config['features.shell_tool']!==false || m.params.config['mcp_servers.fixture.enabled']!==false || m.params.allowProviderModelFallback!==false) process.exit(2);
 reply(m,{thread:{id:'thread'},model:'gpt-6-astra',modelProvider:'openai',sandbox:{type:'readOnly'}});
}
if(m.method==='turn/start') {
 global.start=m;
 send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}});
 send({id:1,method:'item/tool/call',params:{threadId:'thread',turnId:'foreign-turn',callId:'foreign',tool:'probe',arguments:{value:'no'}}});
 send({id:2,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'invalid',tool:'probe',arguments:{value:123}}});
 send({id:3,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'same',tool:'probe',arguments:{value:'yes'}}});
 send({id:4,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'same',tool:'probe',arguments:{value:'yes'}}});
}
if(m.id===4 && m.result) {
 send({method:'item/agentMessage/delta',params:{threadId:'thread',turnId:'foreign-turn',itemId:'wrong',delta:'stale'}});
 send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'agentMessage',id:'answer',text:'done'}}});
 send({method:'thread/tokenUsage/updated',params:{threadId:'thread',turnId:'turn',tokenUsage:{total:{inputTokens:9,outputTokens:2,totalTokens:11},last:{inputTokens:4,outputTokens:1,totalTokens:5}}}});
 send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
 reply(global.start,{turn:{id:'turn'}});
}
`);
  const session = new CodexSession(f.client); let calls = 0;
  try {
    await f.client.initialize();
    await session.start(f.directory, 'Fixture instructions.', [{ type: 'function', function: { name: 'probe', description: 'Fixture', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } } }], async () => { calls++; return { ok: true }; });
    const result = await session.run('Fixture request.');
    assert.equal(calls, 1); assert.equal(result.text, 'done'); assert.equal(result.usage.totalTokens, 11);
    assert.equal(result.usage.cost, null); assert.equal(result.status, 'completed');
  } finally { await session.close(); await f.close(); }
});

test('transport disconnect rejects pending requests instead of reporting a successful empty turn', async () => {
  const f = await fixture(`if(m.method==='initialize') reply(m,{}); if(m.method==='quit') process.exit(0);`);
  try { await f.client.initialize(); await assert.rejects(f.client.request('quit'), /disconnected/); }
  finally { await f.close(); }
});
