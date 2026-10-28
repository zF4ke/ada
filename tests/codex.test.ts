import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { CodexClient, CodexRpcError, record, resolveCodexCommand, codexEnvironment } from '../apps/server/src/codex/client.ts';
import { discoverCodex } from '../apps/server/src/codex/discovery.ts';
import { CodexSession, codexToolNamespace } from '../apps/server/src/codex/session.ts';
import { CodexProposals } from '../apps/server/src/codex/proposal.ts';
import { CodexRoute } from '../apps/server/src/codex/route.ts';
import { validateConfiguration } from '../apps/server/src/models/service.ts';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';
import { codexErrorCode, codexTurnError } from '../apps/server/src/codex/errors.ts';
import { ModelError } from '../apps/server/src/models/json.ts';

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

test('Codex subprocess preserves its account location but cannot inherit another agent identity or API billing key', () => {
  const source = { CODEX_HOME: 'owner-account-location', CODEX_SESSION_ID: 'another-session', codex_thread_id: 'another-thread', T3_ACP_MCP_NODE: 'another-host', T3CODE_CLI_PATH: 'another-client', OPENAI_API_KEY: 'unused-fixture-key', HTTPS_PROXY: 'fixture-proxy', PATH: 'fixture-path' };
  assert.deepEqual(codexEnvironment(source), { CODEX_HOME: source.CODEX_HOME, HTTPS_PROXY: source.HTTPS_PROXY, PATH: source.PATH });
  assert.equal(source.CODEX_SESSION_ID, 'another-session');
});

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

test('Codex uses an npm CLI installation when no codex.exe is available', async () => {
  const installed = join('C:', 'Codex', 'codex.exe'), shim = join('C:', 'npm', 'codex.cmd');
  const entry = join(dirname(shim), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  const exists = async (path: string) => path === entry;
  assert.deepEqual(await resolveCodexCommand(installed, [], [shim], process.execPath, exists),
    { executable: process.execPath, arguments: [entry] });
  assert.deepEqual(await resolveCodexCommand(installed, [join('C:', 'bin', 'codex.exe')], [shim], process.execPath,
    async path => path === join('C:', 'bin', 'codex.exe') || path === entry),
    { executable: join('C:', 'bin', 'codex.exe'), arguments: [] });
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
 if(m.params.config['features.shell_tool']!==false || m.params.config['mcp_servers.fixture.enabled']!==false || m.params.allowProviderModelFallback!==false || m.params.sandbox!=='danger-full-access' || m.params.approvalPolicy!=='never') process.exit(2);
 reply(m,{thread:{id:'thread'},model:'gpt-6-astra',modelProvider:'openai',sandbox:{type:'dangerFullAccess'}});
}
if(m.method==='turn/start') {
 global.start=m;
 send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}});
 send({method:'item/reasoning/textDelta',params:{threadId:'thread',turnId:'foreign-turn',delta:'stale private text'}});
 send({method:'item/reasoning/textDelta',params:{threadId:'thread',turnId:'turn',delta:'private text'}});
 send({id:1,method:'item/tool/call',params:{threadId:'thread',turnId:'foreign-turn',callId:'foreign',namespace:'${codexToolNamespace}',tool:'probe',arguments:{value:'no'}}});
 send({id:2,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'invalid',namespace:'${codexToolNamespace}',tool:'probe',arguments:{value:123}}});
 send({id:5,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'foreign-namespace',namespace:'unowned',tool:'probe',arguments:{value:'no'}}});
 send({id:6,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'default-namespace',tool:'probe',arguments:{value:'no'}}});
 send({id:3,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'same',namespace:'${codexToolNamespace}',tool:'probe',arguments:{value:'yes'}}});
 send({id:4,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'same',namespace:'${codexToolNamespace}',tool:'probe',arguments:{value:'yes'}}});
}
if([5,6].includes(m.id) && m.error) global.unowned=(global.unowned||0)+1;
if(m.id===4 && m.result) {
 if(global.unowned!==2) process.exit(8);
 send({method:'item/agentMessage/delta',params:{threadId:'thread',turnId:'foreign-turn',itemId:'wrong',delta:'stale'}});
 send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'agentMessage',id:'answer',text:'done'}}});
 send({method:'thread/tokenUsage/updated',params:{threadId:'thread',turnId:'turn',tokenUsage:{total:{inputTokens:9,outputTokens:2,totalTokens:11},last:{inputTokens:4,outputTokens:1,totalTokens:5}}}});
 send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
 reply(global.start,{turn:{id:'turn'}});
}
`);
  const phases: string[] = [];
  const thinking: string[] = [];
  const session = new CodexSession(f.client, 'gpt-6-astra', (phase, visible) => { phases.push(phase); if (visible) thinking.push(visible.text); }); let calls = 0;
  try {
    await f.client.initialize();
    await session.start(f.directory, 'Fixture instructions.', [{ type: 'function', function: { name: 'probe', description: 'Fixture', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false } } }], async () => { calls++; return { ok: true }; });
    const result = await session.run('Fixture request.');
    assert.equal(calls, 1); assert.equal(result.text, 'done'); assert.equal(result.usage.totalTokens, 11);
    assert.equal(result.usage.cost, null); assert.equal(result.status, 'completed');
    assert.deepEqual(phases, ['reasoning', 'tool-proposal', 'tool-proposal', 'tool-proposal']);
    assert.deepEqual(thinking, ['private text']);
  } finally { await session.close(); await f.close(); }
});

test('transport disconnect rejects pending requests instead of reporting a successful empty turn', async () => {
  const f = await fixture(`if(m.method==='initialize') reply(m,{}); if(m.method==='quit') process.exit(0);`);
  try { await f.client.initialize(); await assert.rejects(f.client.request('quit'), /disconnected/); }
  finally { await f.close(); }
});

test('cancelling a pending Codex proposal closes its session and publishes no executable result', async () => {
  const f = await fixture(ready + `if(m.method==='turn/start') {
    const payload=JSON.parse(m.params.input[0].text);
    if(!payload.messages || payload.tools) process.exit(9);
    send({method:'turn/started',params:{threadId:'thread',turn:{id:'pending'}}});
    reply(m,{turn:{id:'pending'}});
  }
  if(m.method==='turn/interrupt') reply(m,{});`);
  const abort = new AbortController(), events: ModelStreamEvent[] = [];
  try {
    await f.client.initialize();
    const adapter = new CodexProposals(f.directory, async () => f.client);
    const timer = setTimeout(() => abort.abort(), 100);
    try {
      await assert.rejects(async () => {
        for await (const event of adapter.chat({ messages: [{ role: 'user', content: 'Fixture' }] }, abort.signal)) events.push(event);
      });
    } finally { clearTimeout(timer); }
    assert.equal(events.some(event => event.kind === 'result'), false);
  } finally { await f.close(); }
});

const ready = `
if(m.method==='initialize') reply(m,{});
if(m.method==='account/read') reply(m,{account:{type:'chatgpt'}});
if(m.method==='model/list') reply(m,{data:[{id:'gpt-6-astra'}]});
if(m.method==='account/rateLimits/read') reply(m,{rateLimits:{},ordinaryUsageAllowed:true});
if(m.method==='config/read') reply(m,{config:{}});
if(m.method==='thread/start') reply(m,{thread:{id:'thread',ephemeral:m.params.ephemeral,path:null},model:'gpt-6-astra',modelProvider:'openai',sandbox:{type:'readOnly'}});
`;

for (const live of [false, true]) test(`Codex accepts plan metadata and rejects unknown item types with a precise diagnostic, ${live ? 'native continuation' : 'single turn'}`, async () => {
  for (const type of ['plan', 'unexpectedFixtureItem']) {
    const f = await fixture(ready + `if(m.method==='turn/start') {
      send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}}); reply(m,{turn:{id:'turn'}});
      send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'${type}',id:'metadata',text:'Fixture plan'}}});
      send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'agentMessage',id:'answer',text:'Fixture answer'}}});
      send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
    }`);
    try {
      await f.client.initialize(); const adapter = new CodexProposals(f.directory, async () => f.client), events: ModelStreamEvent[] = [];
      const run = async () => { for await (const event of adapter.chat({ ...(live ? { sessionId: 'fixture' } : {}), messages: [{ role: 'user', content: 'Fixture' }] }, new AbortController().signal)) events.push(event); };
      if (type === 'plan') { await run(); assert.ok(events.some(event => event.kind === 'result')); }
      else { await assert.rejects(run, /unsupported item.*unexpectedFixtureItem/); assert.equal(events.some(event => event.kind === 'result'), false); }
      await adapter.close();
    } finally { await f.close(); }
  }
});

test('Codex registers reserved shell names in its owned namespace and exposes native functions directly', async () => {
  const f = await fixture(ready.replace("if(m.method==='thread/start') reply", `if(m.method==='thread/start') {
 const mode=m.params.config['features.code_mode'];
 if(!mode || mode.enabled!==false || JSON.stringify(mode.direct_only_tool_namespaces)!=='${JSON.stringify([codexToolNamespace])}' || m.params.config['features.code_mode_only_strict_3p_tools']!==false || m.params.config['features.code_mode_host']!==false || m.params.config['features.sleep_tool']!==false || m.params.config['agents.enabled']!==false || m.params.config['tools.experimental_request_user_input.enabled']!==false || m.params.config['tools.update_plan.enabled']!==false) process.exit(6);
 const namespace=m.params.dynamicTools[0];
 if(m.params.dynamicTools.length!==1 || namespace.type!=='namespace' || namespace.name!=='${codexToolNamespace}' || namespace.tools.length!==1 || namespace.tools[0].name!=='exec_command') process.exit(7);
}
if(m.method==='thread/start') reply`) + `
if(m.method==='turn/start') {
 send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}}); reply(m,{turn:{id:'turn'}});
 send({id:71,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'native-call',namespace:'${codexToolNamespace}',tool:'exec_command',arguments:{value:'observed'}}});
}
if(m.id===71 && m.result) {
 const receipt=JSON.parse(m.result.contentItems[0].text);
 if(receipt.executed!==false || receipt.recorded!==true) process.exit(8);
 send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'agentMessage',id:'claim',text:'I executed the probe.'}}});
 send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
}`);
  try {
    await f.client.initialize();
    const adapter = new CodexProposals(f.directory, async () => f.client), events: ModelStreamEvent[] = [];
    for await (const event of adapter.chat({ messages: [{ role: 'user', content: 'Fixture' }], toolChoice: 'required', tools: [{ type: 'function', function: {
      name: 'exec_command', description: 'Fixture', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false },
    } }] }, new AbortController().signal)) events.push(event);
    const result = events.find(event => event.kind === 'result');
    assert.deepEqual(result?.tools, [{ id: 'native-call', name: 'exec_command', arguments: { value: 'observed' } }]);
    assert.equal(events.some(event => event.kind === 'text'), false);
    assert.equal(result?.continuation?.content, null);
  } finally { await f.close(); }
});

test('Codex input-length rejection requests rebuilt context without leaking provider detail', async () => {
  const f = await fixture(ready + `if(m.method==='turn/start') send({id:m.id,error:{code:-32602,message:'Invalid input length. PRIVATE_PROVIDER_DETAIL'}});`);
  try {
    await f.client.initialize();
    const adapter = new CodexProposals(f.directory, async () => f.client);
    await assert.rejects(async () => {
      for await (const _event of adapter.chat({ messages: [{ role: 'user', content: 'Fixture' }] }, new AbortController().signal)) {}
    }, (error: unknown) => {
      const value = error as { code: string; retryable: boolean; message: string };
      return value.code === 'input_limit' && !value.retryable && !value.message.includes('PRIVATE_PROVIDER_DETAIL');
    });
  } finally { await f.close(); }
});

for (const sessionId of [undefined, 'native-context-limit']) test(`Codex native context-window errors request context recovery with ${sessionId ? 'live' : 'one-shot'} inference`, async () => {
  const f = await fixture(ready + `if(m.method==='turn/start') {
    send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}}); reply(m,{turn:{id:'turn'}});
    send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'failed',error:{codexErrorInfo:'contextWindowExceeded',message:'PRIVATE_PROVIDER_DETAIL'}}}});
  }`);
  try {
    await f.client.initialize();
    const adapter = new CodexProposals(f.directory, async () => f.client);
    await assert.rejects(async () => {
      for await (const _event of adapter.chat({ sessionId, messages: [{ role: 'user', content: 'Fixture' }] }, new AbortController().signal)) {}
    }, (error: unknown) => error instanceof ModelError && error.code === 'input_limit' && !error.retryable && !error.message.includes('PRIVATE_PROVIDER_DETAIL'));
  } finally { await f.close(); }
});

test('Codex accepts a corrected proposal after rejecting invalid arguments in the same turn', async () => {
  const f = await fixture(ready + `
if(m.method==='turn/start') {
 send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}});
 reply(m,{turn:{id:'turn'}});
 send({id:71,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'bad',namespace:'${codexToolNamespace}',tool:'probe',arguments:{value:123}}});
}
if(m.id===71 && m.result) {
 if(m.result.success!==false || !m.result.contentItems[0].text.includes('/value') || !m.result.contentItems[0].text.includes('string')) process.exit(8);
 send({id:72,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'corrected',namespace:'${codexToolNamespace}',tool:'probe',arguments:{value:'corrected'}}});
}
if(m.id===72 && m.result) send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});`);
  try {
    await f.client.initialize();
    const adapter = new CodexProposals(f.directory, async () => f.client), events: ModelStreamEvent[] = [];
    for await (const event of adapter.chat({ messages: [{ role: 'user', content: 'Fixture' }], tools: [{ type: 'function', function: {
      name: 'probe', description: 'Fixture', parameters: { type: 'object', properties: { value: { type: 'string' } }, required: ['value'], additionalProperties: false },
    } }] }, new AbortController().signal)) events.push(event);
    assert.equal(events.find(event => event.kind === 'result')?.tools[0]?.arguments.value, 'corrected');
  } finally { await f.close(); }
});

test('Codex retains the offending extra field in correction feedback and executes only the corrected call', async () => {
  const f = await fixture(ready + `
if(m.method==='turn/start') {
 send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}}); reply(m,{turn:{id:'turn'}});
 send({id:71,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'bad',namespace:'${codexToolNamespace}',tool:'run_shell',arguments:{command:'synthetic',yield_time_ms:'PRIVATE_REJECTED_VALUE'}}});
}
if(m.id===71 && m.result) {
 send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'agentMessage',id:'diagnostic',text:JSON.stringify(m.result)}}});
 send({id:72,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'corrected',namespace:'${codexToolNamespace}',tool:'run_shell',arguments:{command:'synthetic'}}});
}
if(m.id===72 && m.result) send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});`);
  let executed = 0;
  try {
    await f.client.initialize();
    const session = new CodexSession(f.client);
    await session.start(f.directory, 'Synthetic protocol fixture.', [{ type: 'function', function: { name: 'run_shell', description: 'Fixture',
      parameters: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'], additionalProperties: false } } }], async (_name, args) => {
      executed++; assert.deepEqual(args, { command: 'synthetic' }); return { synthetic: true };
    });
    const completed = await session.run('Synthetic fixture.');
    const feedback = JSON.parse(completed.text) as { success: boolean; contentItems: { text: string }[] };
    assert.equal(feedback.success, false);
    const validation = JSON.parse(feedback.contentItems[0]!.text.split('Validation: ')[1]!) as { issues: { keyword: string; message: string }[] };
    assert.ok(validation.issues.some(issue => issue.keyword === 'additionalProperties' && issue.message.includes('"yield_time_ms"')));
    assert.ok(!completed.text.includes('PRIVATE_REJECTED_VALUE')); assert.equal(executed, 1);
  } finally { await f.close(); }
});

for (const model of ['gpt-6.1-sol', 'gpt-6-luna']) test(`Codex proposals preserve ${model} through discovery, thread creation and turn dispatch`, async () => {
  const f = await fixture(ready.replaceAll('gpt-6-astra', model).replace("if(m.method==='thread/start') reply", `if(m.method==='thread/start' && m.params.model!=='${model}') process.exit(5);\nif(m.method==='thread/start') reply`) + `
if(m.method==='turn/start') {
 if(m.params.model!=='${model}') process.exit(6);
 if(m.params.effort!=='high') process.exit(8);
 send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}});
 reply(m,{turn:{id:'turn'}});
 send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'agentMessage',id:'answer',text:'Selected model response'}}});
 send({method:'thread/tokenUsage/updated',params:{threadId:'thread',turnId:'turn',tokenUsage:{modelContextWindow:123456,total:{inputTokens:9,outputTokens:2,totalTokens:11}}}});
 send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
}`);
  try {
    await f.client.initialize();
    let observed: { capacity: number; model: string } | undefined;
    const adapter = new CodexProposals(f.directory, async () => f.client, (capacity, model) => { observed = { capacity, model }; });
    const events: ModelStreamEvent[] = [];
    for await (const event of adapter.chat({ model, effort: 'high', messages: [{ role: 'user', content: 'Fixture' }] }, new AbortController().signal)) events.push(event);
    assert.ok(events.some(event => event.kind === 'result' && event.status === 'complete'));
    assert.deepEqual(observed, { model, capacity: 123456 });
    const configuration = { version: 1, selected: `codex/${model}`, routes: [{ model: `codex/${model}`, providers: ['codex'], charging: 'subscription' }], embedding: null };
    assert.equal(validateConfiguration(configuration).selected, `codex/${model}`);
    assert.throws(() => validateConfiguration({ ...configuration, routes: [{ ...configuration.routes[0], charging: 'paid', providers: ['openai'] }] }));
  } finally { await f.close(); }
});

test('Codex availability belongs to the selected model, not the presence of Astra', async () => {
  const f = await fixture(ready.replaceAll('gpt-6-astra', 'gpt-6.1-sol'));
  try {
    await f.client.initialize();
    const route = new CodexRoute(f.directory, async () => f.client);
    await route.refresh();
    assert.equal(route.state().available, true);
    assert.equal(route.read().find(model => model.id === 'codex/gpt-6.1-sol')?.endpoints.length, 1);
    // The account's plan decides the list. Unlisted models are not offered as choices.
    assert.deepEqual(route.read().map(model => model.id), ['codex/gpt-6.1-sol']);
    await assert.rejects(route.admit('codex/gpt-6-astra', { images: false }), /not available in this Codex account/);
    assert.equal(route.contextWindow('codex/gpt-6.1-sol'), undefined);
  } finally { await f.close(); }
});

test('Codex follows the plan: hidden models stay out and a missing selection has a listed replacement', async () => {
  const list = "data:[{id:'gpt-reserve',hidden:true},{id:'gpt-5.6-terra',displayName:'GPT-5.6-Terra',hidden:false,isDefault:false,supportedReasoningEfforts:[{reasoningEffort:'low'},{reasoningEffort:'high'}]},{id:'gpt-6-luna',displayName:'GPT-6-Luna',hidden:false,isDefault:true}]";
  const f = await fixture(ready.replace("data:[{id:'gpt-6-astra'}]", list));
  try {
    await f.client.initialize();
    const route = new CodexRoute(f.directory, async () => f.client);
    await route.refresh();
    assert.deepEqual(route.read().map(model => [model.id, model.name]), [['codex/gpt-5.6-terra', 'GPT-5.6-Terra'], ['codex/gpt-6-luna', 'GPT-6-Luna']]);
    assert.deepEqual(route.read()[0]!.reasoning?.supportedEfforts, ['low', 'high']);
    assert.equal(route.replacement('codex/gpt-6-luna', []), undefined, 'A listed selection needs no replacement');
    assert.equal(route.replacement('codex/gpt-6.1-sol', []), 'codex/gpt-6-luna', 'Codex default first when nothing else is enabled');
    assert.equal(route.replacement('codex/gpt-6.1-sol', ['codex/gpt-6.1-sol', 'codex/gpt-5.6-terra']), 'codex/gpt-5.6-terra', 'An enabled listed model wins');
  } finally { await f.close(); }
});

test('Codex rejects a provider substitution for the requested subscription model', async () => {
  const f = await fixture(ready.replace("data:[{id:'gpt-6-astra'}]", "data:[{id:'gpt-6-sol'}]"));
  const session = new CodexSession(f.client, 'gpt-6-sol');
  try {
    await f.client.initialize();
    await assert.rejects(session.start(f.directory, 'Fixture', [], async () => ({})), /changed the requested route/);
  } finally { await session.close(); await f.close(); }
});

test('Codex attaches retained image bytes natively and removes temporary copies after the turn', async () => {
  const f = await fixture(ready + `if(m.method==='turn/start') {
    const input=m.params.input;
    const image=input.find(part=>part.type==='localImage');
    if(!image || image.detail!=='high' || require('node:fs').readFileSync(image.path).toString()!=='fixture bytes') process.exit(3);
    if(input[0].text.includes('base64') || !input[0].text.includes('Ada image 1, message 0')) process.exit(4);
    send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}});
    reply(m,{turn:{id:'turn'}});
    send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'agentMessage',id:'answer',text:'Observed'}}});
    send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
  }`);
  try {
    await f.client.initialize();
    const adapter = new CodexProposals(f.directory, async () => f.client), events: ModelStreamEvent[] = [];
    for await (const event of adapter.chat({ messages: [{ role: 'user', content: [
      { type: 'text', text: 'Read this.' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.from('fixture bytes').toString('base64')}`, detail: 'high' } },
    ] }] }, new AbortController().signal)) events.push(event);
    assert.equal(events.find(event => event.kind === 'text')?.text, 'Observed');
    const folder = join(f.directory, 'codex-workspace');
    assert.equal((await readdir(folder)).some(name => name.startsWith('image-')), false);
    await writeFile(join(folder, 'image-11111111-1111-1111-1111-111111111111.png'), 'interrupted');
    await writeFile(join(folder, 'owner.png'), 'keep');
    await adapter.recoverImages();
    assert.deepEqual(await readdir(folder), ['owner.png']);
  } finally { await f.close(); }
});

test('compaction handles completion both before and after acknowledgement', async () => {
  for (const early of [true, false]) {
    const f = await fixture(ready + `if(m.method==='thread/compact/start') {
      const complete=()=>{
        send({method:'turn/started',params:{threadId:'thread',turn:{id:'compact'}}});
        send({method:'item/completed',params:{threadId:'thread',turnId:'compact',item:{type:'contextCompaction'}}});
        send({method:'turn/completed',params:{threadId:'thread',turn:{id:'compact',status:'completed'}}});
      };
      if(${early}) {complete();reply(m,{});} else {reply(m,{});setTimeout(complete,10);}
    }`);
    const session = new CodexSession(f.client);
    try {
      await f.client.initialize(); await session.start(f.directory, 'Fixture', [], async () => ({}));
      const turn = await session.compact();
      assert.equal(turn.compacted, true); assert.equal(turn.turnId, 'compact'); assert.equal(turn.status, 'completed');
    } finally { await session.close(); await f.close(); }
  }
});

test('Codex native proposals preserve call identities, parallel actions and arguments without executing them', async () => {
  for (const mode of ['valid', 'invalid', 'duplicate', 'different', 'builtin']) {
    const candidate = { path: 'result.txt', content: mode === 'invalid' ? 123 : 'Ada fixture' };
    const f = await fixture(ready + `
if(m.method==='turn/start') {
 if(m.params.model!=='gpt-6-astra') process.exit(2);
 const input=JSON.parse(m.params.input[0].text); if(input.tools) process.exit(3);
 send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}});
 reply(m,{turn:{id:'turn'}});
 send({id:7,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'proposal',namespace:'${codexToolNamespace}',tool:'write_file',arguments:${JSON.stringify(candidate)}}});
}
if(m.id===7 && m.result) {
 if(['duplicate','different'].includes('${mode}')) send({id:8,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'${mode === 'duplicate' ? 'proposal' : 'second'}',namespace:'${codexToolNamespace}',tool:'write_file',arguments:${JSON.stringify(mode === 'different' ? { path: 'other.txt', content: 'second independent native proposal' } : candidate)}}});
 else {
  send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'${mode === 'builtin' ? 'commandExecution' : 'dynamicToolCall'}'}}});
  send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
 }
}
if(m.id===8 && m.result) send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});`);
    try {
      await f.client.initialize();
      const adapter = new CodexProposals(f.directory, async () => f.client), events: ModelStreamEvent[] = [];
      const run = async () => { for await (const event of adapter.chat({ messages: [{ role: 'user', content: 'Write a fixture' }], tools: [{ type: 'function', function: { name: 'write_file', description: 'Write', parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false } } }] }, new AbortController().signal)) events.push(event); };
      if (mode === 'invalid' || mode === 'builtin') await assert.rejects(run, mode === 'builtin' ? /unsupported item/ : /schema/);
      else {
        await run();
        const result = events.find(event => event.kind === 'result');
        assert.equal(result?.tools[0]?.id, 'proposal'); assert.equal(result?.tools[0]?.arguments.content, 'Ada fixture');
        assert.equal(result?.tools.length, mode === 'different' ? 2 : 1);
        if (mode === 'different') assert.equal(result?.tools[1]?.arguments.path, 'other.txt');
        const usage = events.find(event => event.kind === 'usage');
        assert.equal(usage?.usage.billing, 'subscription'); assert.equal(usage?.usage.cost, null);
      }
      const { existsSync } = await import('node:fs');
      assert.equal(existsSync(join(f.directory, 'codex-workspace', 'result.txt')), false);
    } finally { await f.close(); }
  }
});

for (const text of ['Plain answer', JSON.stringify({ text: '', actions: [{ name: 'interpret_input', arguments: { consequences: [] } }] })]) test('Codex requires native calls and never parses assistant text as executable actions', async () => {
  const f = await fixture(ready + `
if(m.method==='turn/start') {
 const request=JSON.parse(m.params.input[0].text);
 if(request.toolChoice!=='required') process.exit(4);
 send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}});
 reply(m,{turn:{id:'turn'}});
 send({method:'item/completed',params:{threadId:'thread',turnId:'turn',item:{type:'agentMessage',id:'answer',text:${JSON.stringify(text)}}}});
 send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});
}`);
  try {
    await f.client.initialize();
    const adapter = new CodexProposals(f.directory, async () => f.client);
    const tool = { type: 'function' as const, function: { name: 'interpret_input', description: 'Interpret', parameters: { type: 'object', properties: { consequences: { type: 'array' } }, required: ['consequences'] } } };
    const run = async () => { for await (const _event of adapter.chat({ messages: [{ role: 'user', content: 'Fixture' }], tools: [tool], toolChoice: 'required' }, new AbortController().signal)) {} };
    await assert.rejects(run, /valid native Ada tool proposal/);
  } finally { await f.close(); }
});

test('Codex rejects a required tool request with no offered tools before launching a model', async () => {
  let launches = 0;
  const adapter = new CodexProposals('unused', async () => { launches++; throw new Error('Must not launch.'); });
  await assert.rejects(async () => {
    for await (const _event of adapter.chat({ messages: [], toolChoice: 'required' }, new AbortController().signal)) {}
  }, /must offer at least one tool/);
  assert.equal(launches, 0);
});

test('Codex authentication and transient failures remain distinguishable without retaining provider secrets', () => {
  const code = codexErrorCode({ codexErrorInfo: 'other', message: 'unexpected status 401 Unauthorized: Incorrect API key provided: fixture-secret' });
  const error = codexTurnError(code);
  assert.equal(error.code, 'codex_unauthorized'); assert.equal(error.retryable, false);
  assert.match(error.message, /Sign in to Codex again/); assert.ok(!JSON.stringify(error).includes('fixture-secret'));
  assert.equal(codexTurnError(codexErrorCode({ codexErrorInfo: { responseStreamDisconnected: { httpStatusCode: 503 } } })).retryable, true);
  assert.equal(codexErrorCode({ codexErrorInfo: 'unexpected-private-value' }), 'other');
});


test('Codex cumulative usage is charged once per turn and late prior-turn output cannot enter a quota failure', async () => {
  const f = await fixture(ready + `
if(m.method==='turn/start') {
 global.n=(global.n||0)+1; const id='turn-'+global.n;
 send({method:'turn/started',params:{threadId:'thread',turn:{id}}}); reply(m,{turn:{id}});
 if(global.n===2) send({method:'item/completed',params:{threadId:'thread',turnId:'turn-1',item:{type:'agentMessage',id:'late',text:'Stale success'}}});
 const total=global.n===1?{inputTokens:10,outputTokens:4,totalTokens:14}:{inputTokens:13,outputTokens:5,totalTokens:18};
 for(let i=0;i<3;i++) send({method:'thread/tokenUsage/updated',params:{threadId:'thread',turnId:id,tokenUsage:{total}}});
 send({method:'turn/completed',params:{threadId:'thread',turn:{id,status:global.n===1?'completed':'failed',...(global.n===2?{error:{codexErrorInfo:'usageLimitExceeded',message:'Private provider detail'}}:{})}}});
}`);
  const session = new CodexSession(f.client);
  try {
    await f.client.initialize(); await session.start(f.directory, 'Fixture', [], async () => ({}));
    const first = await session.run('First'); assert.equal(first.usage.inputTokens, 10); assert.equal(first.usage.outputTokens, 4);
    const next = await session.run('Next'); assert.equal(next.usage.inputTokens, 3); assert.equal(next.usage.outputTokens, 1);
    assert.equal(next.status, 'failed'); assert.equal(next.errorCode, 'usageLimitExceeded'); assert.equal(next.text, '');
    assert.equal(next.usage.cost, null); assert.equal(codexTurnError(next.errorCode).retryable, true);
    assert.ok(!JSON.stringify(next).includes('Private provider detail'));
  } finally { await session.close(); await f.close(); }
});

test('Codex resume rejects an unreconciled active turn before dispatching more work', async () => {
  const f = await fixture(ready + `
if(m.method==='thread/resume') reply(m,{thread:{id:'thread',turns:[{id:'old',status:'inProgress'}]},model:'gpt-6-astra',modelProvider:'openai',sandbox:{type:'readOnly'}});
if(m.method==='turn/start') process.exit(2);`);
  const session = new CodexSession(f.client);
  try {
    await f.client.initialize();
    await assert.rejects(session.resume('thread', f.directory, 'Fixture', [], async () => ({})), /active work/);
    await assert.rejects(session.run('Must not dispatch'), /not ready/);
  } finally { await session.close(); await f.close(); }
});


test('Codex admission reuses bounded metadata while explicit refresh and expiry discover anew', async () => {
  const fixtures: Awaited<ReturnType<typeof fixture>>[] = [];
  let now = 1000, launches = 0;
  const root = await mkdtemp(join(tmpdir(), 'Ada Codex protocol '));
  const route = new CodexRoute(root, async () => {
    launches++; const f = await fixture(ready); fixtures.push(f); await f.client.initialize(); return f.client;
  }, () => now);
  try {
    await route.admit('codex/gpt-6-astra', { images: false });
    await route.admit('codex/gpt-6-astra', { images: false });
    assert.equal(launches, 1);
    await route.refresh(); assert.equal(launches, 2);
    now += 60_000;
    await route.admit('codex/gpt-6-astra', { images: false }); assert.equal(launches, 3);
    await assert.rejects(route.admit('codex/gpt-6-luna', { images: false }), /not available/);
  } finally {
    for (const f of fixtures) await f.close();
    assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith('Ada Codex protocol '));
    await rm(root, { recursive: true, force: true });
  }
});

test('Codex quota admission is retryable and discovers a reset without an inference turn', async () => {
  const fixtures: Awaited<ReturnType<typeof fixture>>[] = [], root = await mkdtemp(join(tmpdir(), 'Ada Codex quota '));
  let exhausted = true;
  const route = new CodexRoute(root, async () => {
    const f = await fixture(exhausted ? ready.replace('ordinaryUsageAllowed:true', 'ordinaryUsageAllowed:false') : ready);
    fixtures.push(f); await f.client.initialize(); return f.client;
  });
  try {
    await assert.rejects(route.admit('codex/gpt-6-astra', { images: false }), error => {
      assert.ok(error instanceof ModelError); assert.equal(error.code, 'codex_usageLimitExceeded'); assert.equal(error.retryable, true); assert.equal(error.retryAfterMs, 60_000); return true;
    });
    assert.equal(route.configured('codex/gpt-6-astra'), true);
    assert.equal(route.configured('codex/gpt-6-luna'), false);
    exhausted = false;
    assert.ok((await route.admit('codex/gpt-6-astra', { images: false })).endpoints.length);
    assert.equal(fixtures.length, 2);
  } finally { for (const f of fixtures) await f.close(); await rm(root, { recursive: true, force: true }); }
});
