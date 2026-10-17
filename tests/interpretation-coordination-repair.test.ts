import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/configuration.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

for (const status of ['stopped', 'completed'] as const) test(`inactive ${status} coordination gets actionable repair feedback instead of a fresh-context loop`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada coordination repair ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const peer = randomUUID(), source = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'Use the open circle.' };
  await persistence.work('apply', { kind: 'start', taskId: peer, commandId: randomUUID(), goal: 'Disposable earlier work.', model: 'fixture' });
  if (status === 'stopped') await persistence.work('apply', { kind: 'stop', taskId: peer, revision: (await persistence.work('task', peer))!.revision, commandId: randomUUID() });
  else { const claim = (await persistence.work('claim'))!; await persistence.work('advance', claim, 'completed', null, null); }
  const revision = (await persistence.work('task', peer))!.revision, attempts = new Map<string, ModelAttempt>(); let calls = 0;
  const models = { state: () => ({ configuration: defaultConfiguration(), catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }),
    async attempt(id: string) { return attempts.get(id); }, async invoke(raw: unknown): Promise<ModelAttempt> {
      const request = parseModelRequest(raw); calls++; assert.ok(calls <= 2);
      if (calls === 2) assert.ok(request.messages.some(m => typeof m.content === 'string' && /active owner root/.test(m.content)), 'The model must receive the actual coordination refusal.');
      const id = randomUUID(), args = { consequences: [{ kind: 'start', goal: 'Apply the requested disposable choice.', span: { start: 0, end: source.content.length, quote: source.content }, ...(calls === 1 ? { coordinateWith: [{ taskId: peer, revision }] } : {}) }] };
      const result: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: 1, outputTokens: 1, cost: 0, accounting: 'observed' }, tools: [{ id, name: 'interpret_input', arguments: args }],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'interpret_input', arguments: JSON.stringify(args) } }] } };
      attempts.set(request.id, result); return result;
    } };
  const interpreter = new ConversationInterpreter(persistence, models, { async refresh() {} }, undefined, undefined, () => 1);
  try {
    await persistence.accept(source); interpreter.kick(); const deadline = Date.now() + 5000;
    let handling;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(done => setTimeout(done, 10)); }
    while (['pending', 'interpreting'].includes(handling?.status ?? '') && Date.now() < deadline);
    assert.equal(handling?.status, 'handled'); assert.equal(calls, 2); assert.equal(handling.taskIds.length, 1);
    assert.equal((await persistence.work('task', peer))!.status, status); assert.equal((await persistence.work('task', peer))!.revision, revision);
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
