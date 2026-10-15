import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import type { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

async function main() {
  if (!process.argv.includes('--live')) { console.log('Pass --live to test synthetic conversation through the Codex subscription.'); return; }
  const directory = await mkdtemp(join(tmpdir(), 'Ada live conversation ')), model = 'codex/gpt-6.1-sol';
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ version: 1, selected: model, routes: [{ model, providers: ['codex'], charging: 'subscription', effort: 'low' }], embedding: null });
  const models = new ModelService(persistence, directory); await models.initialize();
  const attempts = new Map<string, ModelAttempt>(), requests: { id: string; historySources: number }[] = [];
  const observed = { state: () => models.state(), contextWindow: (id: string) => models.contextWindow(id), contextLimits: (id: string) => models.contextLimits(id),
    attempt: async (id: string) => { const value = await models.attempt(id); if (value) attempts.set(id, value); return value; },
    invoke: async (request: ReturnType<typeof parseModelRequest>, signal?: AbortSignal) => {
      const context = request.messages.flatMap(message => { try { const item = JSON.parse(String(message.content)); return item?.currentSource ? [item] : []; } catch { return []; } })[0];
      requests.push({ id: request.id, historySources: context?.history?.items?.length ?? 0 });
      const value = await models.invoke(request, signal); attempts.set(value.id, value); return value;
    } };
  const interpreter = new ConversationInterpreter(persistence, observed, { refresh: async () => {} });
  let fault: unknown; interpreter.on('fault', error => { fault = error; });
  const turns = [
    'For this conversation, I am planning to visit Porto on Saturday with my sister. We have not picked a restaurant. Just keep this context, no task.',
    'Her name is Mira and our budget is 35 euros each. Just keeping the details here, no task.',
    'Actually we are going on Sunday, not Saturday. Just correcting that detail.',
    'Do you have our recent messages? Tell me the city, day, companion and budget using what I already told you.',
  ];
  const results = [], began = performance.now();
  try {
    for (const content of turns) {
      const commandId = randomUUID(), started = performance.now();
      await persistence.accept({ version: 1, conversationId: 'main', commandId, content }); interpreter.kick();
      let handling;
      while (performance.now() - started < 120_000) {
        if (fault) throw fault;
        handling = await persistence.interpretation('get', commandId);
        if (handling && !['pending', 'interpreting'].includes(handling.status)) break;
        await delay(100);
      }
      assert.equal(handling?.status, 'handled', handling?.error ?? 'Conversation did not finish.');
      results.push({ commandId, elapsedMs: Math.round(performance.now() - started), replies: handling.consequences.filter(item => item.kind === 'reply').map(item => item.text) });
    }
    const answer = results.at(-1)!.replies.join('\n');
    for (const detail of [/Porto/i, /Sunday/i, /Mira/i, /35/]) assert.match(answer, detail);
    assert.ok(!/omitted|context limit|need to fetch|cannot see/i.test(answer));
    assert.equal(new Set([...attempts.values()].map(item => item.providerId)).size, 1, 'Adjacent owner messages reuse the same native Codex thread.');
    assert.equal((await persistence.work('snapshot')).tasks.length, 0, 'Conversation does not manufacture execution tasks.');
    const report = { passed: true, model, effort: 'low', directory, elapsedMs: Math.round(performance.now() - began), turns: results,
      requests, attempts: [...attempts.values()].map(item => ({ id: item.id, status: item.status, providerId: item.providerId, usage: item.usage })) };
    await mkdir('artifacts/conversation-081', { recursive: true });
    await writeFile('artifacts/conversation-081/live.json', JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
  } finally { await interpreter.close(); await models.close(); await persistence.close(); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
