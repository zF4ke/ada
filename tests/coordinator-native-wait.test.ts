import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { CodexClient } from '../apps/server/src/codex/client.ts';
import { CodexProposals, type CodexProposalRequest } from '../apps/server/src/codex/proposal.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkCoordinator } from '../apps/server/src/work/coordinator.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

async function until(predicate: () => Promise<boolean>) {
  for (let attempt = 0; attempt < 1000; attempt++) { if (await predicate()) return; await new Promise(resolve => setTimeout(resolve, 5)); }
  throw new Error('Expected coordinator state did not arrive.');
}

for (const control of [null, 'pause', 'stop'] as const) test(`resource waiting preserves native identity and serialized authority, control=${control}`, { timeout: 20000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada native resource ')), file = join(directory, 'provider.cjs');
  await writeFile(file, `const r=require('node:readline'),thread='native-'+process.pid,send=m=>process.stdout.write(JSON.stringify(m)+'\\n'),reply=(m,result)=>send({id:m.id,result});
const finish=operationId=>send({id:72,method:'item/tool/call',params:{threadId:thread,turnId:'turn',callId:'finish',namespace:'ada',tool:'finish_task',arguments:{outcome:'completed',summary:'Applied the fixture once.',files:[],evidence:[operationId]}}});
r.createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);
if(m.method==='initialize')reply(m,{});
if(m.method==='account/read')reply(m,{account:{type:'chatgpt'}});
if(m.method==='model/list')reply(m,{data:[{id:'gpt-6-astra'}]});
if(m.method==='account/rateLimits/read')reply(m,{rateLimits:{},ordinaryUsageAllowed:true});
if(m.method==='config/read')reply(m,{config:{}});
if(m.method==='thread/start')reply(m,{thread:{id:thread,ephemeral:true,path:null},model:'gpt-6-astra',modelProvider:'openai'});
if(m.method==='turn/start'){reply(m,{turn:{id:'turn'}});send({method:'turn/started',params:{threadId:thread,turn:{id:'turn'}}});const messages=JSON.parse(m.params.input[0].text).messages;let receipt;
for(const x of messages)if(x.role==='tool'){try{const v=JSON.parse(x.content);if(v.result?.fixtureApplied)receipt=v;}catch{}}
if(receipt)finish(receipt.operationId);else send({id:71,method:'item/tool/call',params:{threadId:thread,turnId:'turn',callId:'apply',namespace:'ada',tool:'run_shell',arguments:{script:'fixture'}}});}
if(m.id===71&&m.result){const v=JSON.parse(m.result.contentItems[0].text);finish(v.operationId);}
if(m.id===72&&m.result)send({method:'turn/completed',params:{threadId:thread,turn:{id:'turn',status:'completed'}}});
if(m.method==='turn/interrupt'){reply(m,{});send({method:'turn/completed',params:{threadId:thread,turn:{id:'turn',status:'interrupted'}}});}
});process.stdin.on('end',()=>process.exit(0));`);
  const clients: CodexClient[] = [], adapter = new CodexProposals(directory, async () => {
    const client = new CodexClient({ executable: process.execPath, arguments: [file], cwd: directory }); clients.push(client); await client.initialize(); return client;
  });
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const firstId = randomUUID(), secondId = randomUUID(), attempts = new Map<string, ModelAttempt>(), releases: string[] = [], faults: unknown[] = [];
  let releaseEffect!: () => void, releaseFirstModel!: () => void, running = 0, maximumRunning = 0;
  const effectGate = new Promise<void>(resolve => { releaseEffect = resolve; }), modelGate = new Promise<void>(resolve => { releaseFirstModel = resolve; });
  const identities = new Map<string, string[]>(), effects = new Map<string, number>();
  const models = {
    async invoke(raw: unknown, signal?: AbortSignal) {
      const request = raw as CodexProposalRequest & { id: string };
      if (request.sessionId === firstId && request.messages.some(message => message.role === 'tool' && String(message.content).includes('fixtureApplied'))) await modelGate;
      const result: ModelAttempt = { id: request.id, model: request.model!, startedAt: new Date().toISOString(), status: 'running', text: '', usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' } };
      for await (const event of adapter.chat({ ...request, model: 'gpt-6-astra' }, signal ?? new AbortController().signal)) {
        if (event.kind === 'identity') { result.providerId = event.id; const seen = identities.get(request.sessionId!) ?? []; seen.push(event.id); identities.set(request.sessionId!, seen); }
        if (event.kind === 'result') { result.tools = event.tools; result.continuation = event.continuation; result.status = 'complete'; }
      }
      attempts.set(result.id, result); return result;
    },
    async attempt(id: string) { return attempts.get(id); }, cancel() {},
    async releaseSession(id: string) { releases.push(id); await adapter.release(id); },
  };
  const tools = new LocalTools(directory), prepare = tools.prepare.bind(tools), execute = tools.execute.bind(tools);
  tools.prepare = async (taskId, name, args) => name === 'run_shell' ? [{ key: 'fixture/shared-write', mode: 'write' }] : prepare(taskId, name, args);
  tools.execute = async (taskId, attemptId, name, args, signal, authorize) => {
    if (name !== 'run_shell') return execute(taskId, attemptId, name, args, signal, authorize);
    assert.equal(await authorize(), true); effects.set(taskId, (effects.get(taskId) ?? 0) + 1);
    maximumRunning = Math.max(maximumRunning, ++running);
    try { if (taskId === firstId) await effectGate; return { outcome: 'succeeded', released: true, value: { fixtureApplied: true } }; }
    finally { running--; }
  };
  const work = new WorkCoordinator(persistence, models, tools, 2, () => 5); work.on('fault', error => faults.push(error)); await work.initialize();
  try {
    await work.command({ kind: 'start', commandId: randomUUID(), taskId: firstId, goal: 'Apply first.', model: 'codex/gpt-6.1-sol' });
    await until(async () => effects.has(firstId));
    await work.command({ kind: 'start', commandId: randomUUID(), taskId: secondId, goal: 'Apply second.', model: 'codex/gpt-6.1-sol' });
    await until(async () => (await persistence.work('task', secondId))?.status === 'waiting');
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(releases.includes(secondId), false, 'A resource wait must retain its pending native tool call.');
    if (control) {
      const waiting = (await persistence.work('task', secondId))!;
      await work.command({ kind: control, commandId: randomUUID(), taskId: secondId, revision: waiting.revision });
      assert.ok(releases.includes(secondId), 'Owner controls must release the waiting native session.');
      releaseEffect(); await new Promise(resolve => setTimeout(resolve, 25)); assert.equal(effects.has(secondId), false);
    } else {
      releaseEffect(); await until(async () => (await persistence.work('task', secondId))?.status === 'completed');
      const seen = identities.get(secondId)!; assert.ok(seen.length >= 2); assert.equal(new Set(seen).size, 1, 'Admission after contention must consume the original native pending call.');
      assert.equal(effects.get(secondId), 1); assert.equal(maximumRunning, 1);
      assert.equal((await persistence.work('attempts', secondId)).filter(attempt => attempt.adapter === 'run_shell' && attempt.outcome === 'succeeded').length, 1);
      await until(async () => releases.includes(secondId));
    }
    assert.equal(effects.get(firstId), 1); assert.deepEqual(faults, []);
  } catch (error) {
    const first = await persistence.work('task', firstId), second = await persistence.work('task', secondId);
    console.error(JSON.stringify({ firstStatus: first?.status, secondStatus: second?.status, attempts: attempts.size, faults: faults.map(String), effects: [...effects] }));
    throw error;
  } finally {
    const closing = work.close(); releaseEffect(); releaseFirstModel(); await closing; await adapter.close(); await Promise.all(clients.map(client => client.close())); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada native resource ')); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
