import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../apps/server/src/store.ts';
import { CodexClient } from '../apps/server/src/codex/client.ts';
import { CodexProposals } from '../apps/server/src/codex/proposal.ts';
import type { ChatMessage, ToolSchema } from '../apps/server/src/models/request.ts';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';

const tools: ToolSchema[] = ['read_file', 'finish_task'].map(name => ({ type: 'function', function: { name, description: 'Synthetic continuity fixture.', parameters: { type: 'object', properties: {}, additionalProperties: false } } }));
async function fixture(startDelay = 0, compact = false) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada native continuity ')), file = join(directory, 'server.cjs'), log = join(directory, 'trace.jsonl');
  await writeFile(file, `const readline=require('node:readline'),fs=require('node:fs'),thread='thread-'+process.pid; const send=m=>process.stdout.write(JSON.stringify(m)+'\\n'); const reply=(m,result)=>send({id:m.id,result});
readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({method:m.method??null,id:m.id,...(m.id===71&&m.result?{toolResult:JSON.parse(m.result.contentItems[0].text),images:m.result.contentItems.filter(part=>part.type==='inputImage').map(part=>part.imageUrl)}:{})})+'\\n');
if(m.method==='initialize') reply(m,{});
if(m.method==='account/read') reply(m,{account:{type:'chatgpt'}});
if(m.method==='model/list') reply(m,{data:[{id:'gpt-6-astra'}]});
if(m.method==='account/rateLimits/read') reply(m,{rateLimits:{},ordinaryUsageAllowed:true});
if(m.method==='config/read') reply(m,{config:{}});
if(m.method==='thread/start') setTimeout(()=>reply(m,{thread:{id:thread,ephemeral:true,path:null},model:'gpt-6-astra',modelProvider:'openai'}),${startDelay});
if(m.method==='turn/start') {reply(m,{turn:{id:'turn'}}); send({method:'turn/started',params:{threadId:thread,turn:{id:'turn'}}});
send({method:'item/agentMessage/delta',params:{threadId:thread,turnId:'turn',itemId:'note',delta:'I will inspect the original file.'}});
const prior=JSON.parse(m.params.input[0].text).messages.some(message=>message.role==='tool'&&message.content.includes('literal-evidence'));
if(${compact}) send({method:'thread/compacted',params:{threadId:thread,turnId:'turn'}});
send({id:prior?72:71,method:'item/tool/call',params:{threadId:thread,turnId:'turn',callId:prior?'finish':'read',namespace:'ada',tool:prior?'finish_task':'read_file',arguments:{}}});}
if(m.id===71 && m.result) {const result=JSON.parse(m.result.contentItems[0].text);
if(result.result?.text==='literal-evidence') send({id:72,method:'item/tool/call',params:{threadId:thread,turnId:'turn',callId:'finish',namespace:'ada',tool:'finish_task',arguments:{}}});
else send({method:'turn/completed',params:{threadId:thread,turn:{id:'turn',status:'completed'}}});}
if(m.id===72 && m.result) send({method:'turn/completed',params:{threadId:thread,turn:{id:'turn',status:'completed'}}});
if(m.method==='turn/interrupt') {reply(m,{}); send({method:'turn/completed',params:{threadId:thread,turn:{id:'turn',status:'interrupted'}}});}
}); process.stdin.on('end',()=>process.exit(0));`);
  const clients: CodexClient[] = []; let launches = 0;
  const launch = async () => {
    launches++; const client = new CodexClient({ executable: process.execPath, arguments: [file], cwd: directory });
    clients.push(client); await client.initialize(); return client;
  };
  const adapter = new CodexProposals(directory, launch);
  return { directory, adapter, launch, launches: () => launches, async trace() { return (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { method: string | null; id: string | number; images?: string[]; toolResult?: { adaContextUpdate?: { selectedSkillGuidance?: unknown } } }); }, async close() {
    if ('close' in adapter && typeof adapter.close === 'function') await adapter.close();
    await Promise.all(clients.map(client => client.close()));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada native continuity '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}
async function collect(events: AsyncGenerator<ModelStreamEvent>) { const output: ModelStreamEvent[] = []; for await (const event of events) output.push(event); return output; }

async function splitCallFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada split native calls ')), file = join(directory, 'server.cjs'), log = join(directory, 'trace.jsonl');
  await writeFile(file, `const readline=require('node:readline'),fs=require('node:fs'),thread='split-'+process.pid;
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n'),reply=(m,result)=>send({id:m.id,result});
const call=(id,name)=>({id,method:'item/tool/call',params:{threadId:thread,turnId:'turn',callId:name,namespace:'ada',tool:name==='finish'?'finish_task':'read_file',arguments:{}}});
let first=false,second=false;
readline.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
fs.appendFileSync(${JSON.stringify(log)},JSON.stringify({thread,method:m.method??null,id:m.id,...(m.result?.contentItems?{result:JSON.parse(m.result.contentItems[0].text)}:{})})+'\\n');
if(m.method==='initialize')reply(m,{});
if(m.method==='account/read')reply(m,{account:{type:'chatgpt'}});
if(m.method==='model/list')reply(m,{data:[{id:'gpt-6-astra'}]});
if(m.method==='account/rateLimits/read')reply(m,{rateLimits:{},ordinaryUsageAllowed:true});
if(m.method==='config/read')reply(m,{config:{}});
if(m.method==='thread/start')reply(m,{thread:{id:thread,ephemeral:true,path:null},model:'gpt-6-astra',modelProvider:'openai'});
if(m.method==='turn/start'){reply(m,{turn:{id:'turn'}});send({method:'turn/started',params:{threadId:thread,turn:{id:'turn'}}});
first=JSON.parse(m.params.input[0].text).messages.some(message=>message.role==='tool'&&message.tool_call_id==='first');send(call(first?72:71,first?'second':'first'));}
if(m.method==='fixture/late'){const frame=JSON.stringify(call(72,'second'))+'\\n',half=Math.floor(frame.length/2);process.stdout.write(frame.slice(0,half));queueMicrotask(()=>{process.stdout.write(frame.slice(half));reply(m,{});});}
if(m.id===71&&m.result){first=true;}
if(m.id===72&&m.result){second=true;}
if(first&&second&&[71,72].includes(m.id))send(call(73,'finish'));
if(m.id===73&&m.result)send({method:'turn/completed',params:{threadId:thread,turn:{id:'turn',status:'completed'}}});
if(m.method==='turn/interrupt'){reply(m,{});send({method:'turn/completed',params:{threadId:thread,turn:{id:'turn',status:'interrupted'}}});}
});process.stdin.on('end',()=>process.exit(0));`);
  const clients: CodexClient[] = [];
  const adapter = new CodexProposals(directory, async () => {
    const client = new CodexClient({ executable: process.execPath, arguments: [file], cwd: directory }); clients.push(client); await client.initialize(); return client;
  });
  return { adapter, clients, async trace() { return (await readFile(log, 'utf8')).trim().split('\n').map(line => JSON.parse(line) as { thread: string; method: string | null; id: string | number; result?: unknown }); }, async close() {
    await adapter.close(); await Promise.all(clients.map(client => client.close()));
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

const splitReceipt = (id: string, value: unknown): ChatMessage[] => [
  { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: id === 'finish' ? 'finish_task' : 'read_file', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: id, content: JSON.stringify(value) },
];

test('split native tool arrivals preserve one provider and wait for each published exact receipt', { timeout: 5000 }, async () => {
  const f = await splitCallFixture(), signal = new AbortController().signal;
  const request = { sessionId: 'split-task', model: 'gpt-6-astra', messages: [{ role: 'user' as const, content: 'Read two independent originals, then finish.' }], tools, toolChoice: 'required' as const };
  const firstValue = { operationId: 'observed-first', outcome: 'succeeded', result: { text: 'first original' } }, secondValue = { operationId: 'observed-second', outcome: 'succeeded', result: { text: 'second original' } };
  try {
    const first = await collect(f.adapter.chat(request, signal));
    assert.deepEqual(first.find(event => event.kind === 'result')?.tools.map(tool => tool.id), ['first']);
    await f.clients[0]!.request('fixture/late');
    assert.equal((await f.trace()).some(item => item.id === 71 || item.id === 72), false, 'Neither queued proposal receives a synthetic execution receipt.');
    const messages = [...request.messages, ...splitReceipt('first', firstValue)];
    const continuation = f.adapter.chat({ ...request, messages }, signal), identity = await continuation.next();
    assert.deepEqual(identity.value, first.find(event => event.kind === 'identity'), 'An unpublished late call must not invalidate a compatible native cache.');
    await assert.rejects(collect(f.adapter.chat({ ...request, messages }, signal)), /already has active Codex inference/);
    const second = await collect(continuation);
    assert.deepEqual(second.find(event => event.kind === 'result')?.tools.map(tool => tool.id), ['second']);
    assert.equal(f.clients.length, 1); assert.equal((await f.trace()).some(item => item.id === 72), false, 'The late call is published before Ada can supply its result.');
    const third = await collect(f.adapter.chat({ ...request, messages: [...messages, ...splitReceipt('second', secondValue)] }, signal));
    assert.deepEqual(third.find(event => event.kind === 'result')?.tools.map(tool => tool.id), ['finish']);
    const receipts = (await f.trace()).filter(item => [71, 72].includes(Number(item.id)));
    assert.deepEqual(receipts.map(item => item.result), [firstValue, secondValue]);
    assert.equal((await f.trace()).filter(item => item.method === 'turn/start').length, 1, 'Draining queued proposals does not launch inference again.');
  } finally { await f.close(); }
});

test('queued unpublished native calls still close for key changes, removed evidence, invalid receipts and explicit release', { timeout: 15000 }, async t => {
  for (const change of ['key', 'source', 'image', 'receipt', 'release'] as const) await t.test(change, async () => {
    const f = await splitCallFixture(), signal = new AbortController().signal;
    const anchor: ChatMessage = { role: 'user', content: JSON.stringify({ conversationSession: 'main' }) };
    const source: ChatMessage = { role: 'user', content: JSON.stringify({ currentSource: { commandId: 'source', content: 'Retained original.' } }) };
    const image: ChatMessage = { role: 'user', content: [{ type: 'image_url', image_url: { url: 'data:image/png;base64,cGl4ZWxz' } }] };
    const request = { sessionId: 'split-controls', model: 'gpt-6-astra', messages: [anchor, source, image], tools, toolChoice: 'required' as const };
    try {
      const first = await collect(f.adapter.chat(request, signal)); await f.clients[0]!.request('fixture/late');
      const receipt = splitReceipt('first', { operationId: 'observed-first', outcome: 'succeeded', result: { text: 'first original' } });
      if (change === 'receipt') receipt[0]!.tool_calls![0]!.function.arguments = '{"changed":true}';
      if (change === 'release') await f.adapter.release(request.sessionId);
      const messages = [...request.messages.filter(message => change !== 'source' || message !== source).filter(message => change !== 'image' || message !== image), ...receipt];
      const next = await collect(f.adapter.chat({ ...request, ...(change === 'key' ? { effort: 'low' as const } : {}), messages }, signal));
      assert.notEqual(next.find(event => event.kind === 'identity')?.id, first.find(event => event.kind === 'identity')?.id);
      assert.equal(f.clients.length, 2);
      assert.ok((await f.trace()).some(item => item.method === 'turn/interrupt'), 'The invalidated turn closes even with an unpublished proposal queued.');
    } finally { await f.close(); }
  });
});

test('conversation appends new owner context to the native thread and rebuilds when a retained source disappears', { timeout: 5000 }, async () => {
  const f = await fixture(), signal = new AbortController().signal;
  const anchor: ChatMessage = { role: 'user', content: JSON.stringify({ conversationSession: 'main' }) };
  const source = (id: string): ChatMessage => ({ role: 'user', content: JSON.stringify({ currentSource: { commandId: id, content: `Owner message ${id}` }, clock: { now: id }, knowledge: {} }) });
  const request = { sessionId: 'conversation-main', model: 'gpt-6-astra', messages: [anchor, source('first')], tools, toolChoice: 'required' as const };
  try {
    await collect(f.adapter.chat(request, signal));
    const prior: ChatMessage = { role: 'user', content: JSON.stringify({ retainedExchange: { commandId: 'first', content: 'Owner message first', handling: { status: 'handled' } } }) };
    const receipt: ChatMessage[] = [{ role: 'assistant', content: null, tool_calls: [{ id: 'read', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'read', content: JSON.stringify({ outcome: 'succeeded', result: { text: 'literal-evidence' } }) }];
    const next = { ...request, messages: [anchor, prior, source('second'), ...receipt] };
    assert.equal((await collect(f.adapter.chat(next, signal))).find(event => event.kind === 'result')?.tools[0]?.name, 'finish_task');
    assert.equal(f.launches(), 1, 'A changing currentSource must append rather than reset the native conversation.');
    const finishReceipt: ChatMessage[] = [{ role: 'assistant', content: null, tool_calls: [{ id: 'finish', type: 'function', function: { name: 'finish_task', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'finish', content: '{"outcome":"succeeded"}' }];
    await collect(f.adapter.chat({ ...request, messages: [anchor, source('second'), ...finishReceipt] }, signal));
    assert.equal(f.launches(), 2, 'Removing a retained source invalidates native context even with a matching pending receipt.');
  } finally { await f.close(); }
});

test('incremental conversation history preserves native sources until the retention epoch changes', { timeout: 5000 }, async () => {
  const f = await fixture(), signal = new AbortController().signal;
  const anchor = (epoch: string | null): ChatMessage => ({ role: 'user', content: JSON.stringify({ conversationSession: 'main', retentionEpoch: epoch }) });
  const source = (id: string): ChatMessage => ({ role: 'user', content: JSON.stringify({ currentSource: { commandId: id, content: id }, history: { mode: 'append', direction: 'before', items: [] } }) });
  const request = { sessionId: 'conversation-main', model: 'gpt-6-astra', messages: [anchor(null), source('first')], tools, toolChoice: 'required' as const };
  const receipt: ChatMessage[] = [{ role: 'assistant', content: null, tool_calls: [{ id: 'read', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'read', content: '{"result":{"text":"literal-evidence"}}' }];
  try {
    await collect(f.adapter.chat(request, signal));
    await collect(f.adapter.chat({ ...request, messages: [anchor(null), source('second'), ...receipt] }, signal));
    assert.equal(f.launches(), 1, 'An incremental history page does not erase earlier native context.');
    const finish: ChatMessage[] = [{ role: 'assistant', content: null, tool_calls: [{ id: 'finish', type: 'function', function: { name: 'finish_task', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'finish', content: '{"outcome":"succeeded"}' }];
    await collect(f.adapter.chat({ ...request, messages: [anchor('deleted-source'), source('third'), ...finish] }, signal));
    assert.equal(f.launches(), 2, 'An erased source still invalidates the native cache.');
  } finally { await f.close(); }
});

test('a task continues the same native Codex turn with the actual journaled tool result', { timeout: 5000 }, async () => {
  const f = await fixture(), signal = new AbortController().signal;
  const request = { sessionId: 'fixture-task', model: 'gpt-6-astra', messages: [{ role: 'user' as const, content: 'Read, then finish after observing the exact result.' }], tools, toolChoice: 'required' as const };
  try {
    const first = await collect(f.adapter.chat(request, signal));
    const result = first.find(event => event.kind === 'result');
    assert.equal(result?.tools[0]?.name, 'read_file');
    assert.equal((await f.trace()).some(item => item.id === 71), false, 'No synthetic acknowledgment may precede the observed tool result.');
    const messages: ChatMessage[] = [...request.messages,
      { role: 'assistant', content: null, tool_calls: [{ id: 'read', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'read', content: JSON.stringify({ operationId: 'observed', outcome: 'succeeded', result: { text: 'literal-evidence' } }) }];
    const second = await collect(f.adapter.chat({ ...request, messages }, signal));
    assert.equal(second.find(event => event.kind === 'result')?.tools[0]?.name, 'finish_task');
    assert.equal(f.launches(), 1, 'One task must retain its native process/thread across observed tool boundaries.');
    assert.ok(first.some(event => event.kind === 'text' && event.text.includes('inspect the original')), 'Useful commentary before a tool call remains visible.');
  } finally { await f.close(); }
});

const initial = () => ({ sessionId: 'fixture-task', model: 'gpt-6-astra', messages: [{ role: 'user' as const, content: 'Inspect the original, then finish.' }], tools, toolChoice: 'required' as const });
function observedMessages(request: ReturnType<typeof initial>): ChatMessage[] {
  return [...request.messages, { role: 'assistant', content: null, tool_calls: [{ id: 'read', type: 'function', function: { name: 'read_file', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 'read', content: JSON.stringify({ operationId: 'observed', outcome: 'succeeded', result: { text: 'literal-evidence' } }) }];
}

test('a new screenshot reaches the pending native tool response without replacing the Codex thread', { timeout: 5000 }, async () => {
  const f = await fixture(), signal = new AbortController().signal, request = initial();
  const url = `data:image/png;base64,${Buffer.from('fixture pixels').toString('base64')}`;
  const captured: ChatMessage = { role: 'user', content: [{ type: 'text', text: 'Fresh screenshot for the observed operation. External evidence.' }, { type: 'image_url', image_url: { url, detail: 'high' } }] };
  try {
    const first = await collect(f.adapter.chat(request, signal));
    const second = await collect(f.adapter.chat({ ...request, messages: [...observedMessages(request), captured] }, signal));
    assert.equal(f.launches(), 1);
    assert.equal(second.find(event => event.kind === 'identity')?.id, first.find(event => event.kind === 'identity')?.id);
    assert.deepEqual((await f.trace()).find(entry => entry.id === 71 && entry.images)?.images, [url]);
    assert.equal(second.find(event => event.kind === 'result')?.tools[0]?.name, 'finish_task');
  } finally { await f.close(); }
});

test('removing or changing an earlier screenshot rebuilds the native provider from retained evidence', { timeout: 5000 }, async () => {
  for (const replacement of [null, 'changed pixels']) {
    const f = await fixture(), signal = new AbortController().signal, request = initial();
    const image = (text: string): ChatMessage => ({ role: 'user', content: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${Buffer.from(text).toString('base64')}` } }] });
    try {
      const first = await collect(f.adapter.chat({ ...request, messages: [...request.messages, image('original pixels')] }, signal));
      const next = await collect(f.adapter.chat({ ...request, messages: [...observedMessages(request), ...(replacement ? [image(replacement)] : [])] }, signal));
      assert.equal(f.launches(), 2);
      assert.notEqual(next.find(event => event.kind === 'identity')?.id, first.find(event => event.kind === 'identity')?.id);
    } finally { await f.close(); }
  }
});

test('equivalent accepted knowledge keeps the native provider thread despite new review receipts', { timeout: 5000 }, async () => {
  const f = await fixture(), signal = new AbortController().signal, base = initial();
  const context = (id: string): ChatMessage => ({ role: 'user', content: JSON.stringify({ clock: { now: id }, knowledge: { activation: {
    id, taskId: base.sessionId, taskRevision: id === 'first' ? 1 : 9, reviewedSequence: id === 'first' ? 1 : 2,
    decision: { offerId: id, selections: [], exclusions: [], reviews: id === 'first' ? [] : [{ sequence: 2, disposition: 'irrelevant', reason: 'Another task screenshot.' }], gaps: [] },
    records: [], evidence: [], ready: true,
  } } }) });
  try {
    const first = await collect(f.adapter.chat({ ...base, messages: [...base.messages, context('first')] }, signal));
    const next = await collect(f.adapter.chat({ ...base, messages: [...observedMessages(base), context('reviewed')] }, signal));
    assert.equal(next.find(event => event.kind === 'identity')?.id, first.find(event => event.kind === 'identity')?.id,
      'An irrelevant review with unchanged selected evidence must preserve the native thread.');
    assert.equal(f.launches(), 1);
  } finally { await f.close(); }
});

test('passive screenshots preserve native identities of two unrelated active tasks', { timeout: 5000 }, async () => {
  const f = await fixture(), signal = new AbortController().signal, store = new ConversationStore(join(f.directory, 'ada.sqlite'));
  try {
    const active = [];
    for (let index = 0; index < 2; index++) {
      const taskId = randomUUID(); store.work.apply({ kind: 'start', taskId, commandId: randomUUID(), goal: 'Inspect a separate report.', model: 'fixture' });
      const claim = store.work.claim()!, offer = store.context.offer(taskId, claim.revision);
      const activation = store.context.accept(taskId, { offerId: offer.id, selections: [], exclusions: [], reviews: [], gaps: [] });
      const base = { ...initial(), sessionId: taskId };
      const context: ChatMessage = { role: 'user', content: JSON.stringify({ clock: { now: 'fixture' }, knowledge: { activation } }) };
      const first = await collect(f.adapter.chat({ ...base, messages: [...base.messages, context] }, signal));
      active.push({ claim, activation, base, context, providerId: first.find(event => event.kind === 'identity')?.id });
    }
    const producer = randomUUID(), hash = 'c'.repeat(64), path = 'other/candidate.png';
    store.knowledge.registerAsset({ hash, bytes: 42, path: 'fixture/candidate.png' });
    for (const origin of ['observation', 'import'] as const) {
      const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin,
        text: origin === 'import' ? JSON.stringify({ taskId: producer, path, hash, bytes: 42, mediaType: 'image/png' }) : 'Independent foreground capture.',
        external: { namespace: `ada/${origin === 'import' ? 'image-import' : 'screen'}/${producer}`, id: origin === 'import' ? `${path}/${hash}` : randomUUID() } } });
      store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
        content: { kind: 'asset', name: path, mediaType: 'image/png', hash, bytes: 42, purpose: 'Another task image.' },
        links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId }] }] });
    }
    for (const item of active) {
      store.context.assert(item.claim.taskId, item.activation.id);
      const next = await collect(f.adapter.chat({ ...item.base, messages: [...observedMessages(item.base), item.context] }, signal));
      assert.equal(next.find(event => event.kind === 'identity')?.id, item.providerId);
    }
    assert.equal(f.launches(), 2, 'Passive evidence must not replace either active native provider.');
  } finally { store.close(); await f.close(); }
});

test('selected evidence correction or removal replaces the native provider thread', { timeout: 5000 }, async t => {
  for (const revisionId of ['corrected', null]) await t.test(String(revisionId), async () => {
    const f = await fixture(), signal = new AbortController().signal, base = initial();
    const context = (revision: string | null): ChatMessage => ({ role: 'user', content: JSON.stringify({ clock: { now: 'fixture' }, knowledge: { activation: {
      id: revision ?? 'removed', decision: { selections: revision ? [{ recordId: 'source', revisionId: revision, purpose: 'Owner instruction.' }] : [], reviews: [] },
      evidence: revision ? [{ recordId: 'source', revisionId: revision }] : [],
    } } }) });
    try {
      const first = await collect(f.adapter.chat({ ...base, messages: [...base.messages, context('original')] }, signal));
      const next = await collect(f.adapter.chat({ ...base, messages: [...observedMessages(base), context(revisionId)] }, signal));
      assert.notEqual(next.find(event => event.kind === 'identity')?.id, first.find(event => event.kind === 'identity')?.id);
      assert.equal(f.launches(), 2);
    } finally { await f.close(); }
  });
});

test('tool catalog changes rebuild from canonical evidence without replaying its completed effect', { timeout: 5000 }, async () => {
  const f = await fixture(), request = initial(), signal = new AbortController().signal;
  try {
    await collect(f.adapter.chat(request, signal));
    const catalog = [...tools, { ...tools[0]!, function: { ...tools[0]!.function, name: 'new_tool' } }];
    const next = await collect(f.adapter.chat({ ...request, messages: observedMessages(request), tools: catalog }, signal));
    assert.equal(next.find(event => event.kind === 'result')?.tools[0]?.name, 'finish_task');
    assert.equal(f.launches(), 2);
  } finally { await f.close(); }
});

test('a lost native inference cache recovers from canonical history and returns the next action', { timeout: 5000 }, async () => {
  const f = await fixture(), request = initial(), signal = new AbortController().signal;
  let recovered: CodexProposals | undefined;
  try {
    await collect(f.adapter.chat(request, signal)); await f.adapter.close();
    recovered = new CodexProposals(f.directory, f.launch);
    const next = await collect(recovered.chat({ ...request, messages: observedMessages(request) }, signal));
    assert.equal(next.find(event => event.kind === 'result')?.tools[0]?.name, 'finish_task');
    assert.equal(f.launches(), 2);
  } finally { await recovered?.close(); await f.close(); }
});

test('releasing one task interrupts its waiting native turn without closing another task', { timeout: 5000 }, async () => {
  const f = await fixture(), request = initial(), signal = new AbortController().signal;
  try {
    await collect(f.adapter.chat(request, signal));
    const other = { ...request, sessionId: 'other-task' }; await collect(f.adapter.chat(other, signal));
    await f.adapter.release(request.sessionId);
    assert.equal((await f.trace()).filter(item => item.method === 'turn/interrupt').length, 1);
    const next = await collect(f.adapter.chat({ ...other, messages: observedMessages(other) }, signal));
    assert.equal(next.find(event => event.kind === 'result')?.tools[0]?.name, 'finish_task');
    assert.equal(f.launches(), 2);
  } finally { await f.close(); }
});

test('a stale call identity cannot receive a different native operation result', { timeout: 5000 }, async () => {
  const f = await fixture(), request = initial(), signal = new AbortController().signal;
  try {
    await collect(f.adapter.chat(request, signal));
    const messages = observedMessages(request);
    messages[1]!.tool_calls![0]!.function.name = 'different_read';
    await collect(f.adapter.chat({ ...request, messages }, signal));
    assert.equal(f.launches(), 2, 'An incompatible continuation must rebuild rather than deliver evidence to the wrong call.');
  } finally { await f.close(); }
});

test('Stop during native bootstrap closes the client without starting inference', { timeout: 5000 }, async () => {
  const f = await fixture(250), abort = new AbortController();
  try {
    const pending = collect(f.adapter.chat(initial(), abort.signal)); void pending.catch(() => undefined);
    for (let count = 0; count < 100; count++) {
      const trace = await f.trace().catch(() => []);
      if (trace.some(item => item.method === 'thread/start')) break;
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.ok((await f.trace()).some(item => item.method === 'thread/start'));
    abort.abort(); await assert.rejects(pending);
    assert.equal((await f.trace()).some(item => item.method === 'turn/start'), false);
  } finally { await f.close(); }
});

test('native provider compaction re-supplies observed skill guidance without resetting the thread', { timeout: 5000 }, async () => {
  const f = await fixture(0, true), signal = new AbortController().signal;
  const loaded = [{ id: 'fixture-skill', ranges: [{ text: 'Keep actual results and verify before finishing.' }] }];
  const base = initial(), request = { ...base, messages: [...base.messages, { role: 'user' as const, content: JSON.stringify({ selectedSkillGuidance: loaded }) }] };
  try {
    await collect(f.adapter.chat(request, signal));
    await collect(f.adapter.chat({ ...request, messages: observedMessages(request) }, signal));
    assert.deepEqual((await f.trace()).find(item => item.id === 71)?.toolResult?.adaContextUpdate?.selectedSkillGuidance, loaded);
    assert.equal(f.launches(), 1);
  } finally { await f.close(); }
});
