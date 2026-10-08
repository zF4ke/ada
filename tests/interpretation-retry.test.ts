import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter, interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/configuration.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

test('conversation transport backoff survives recovery, ignores old attempts and resets after semantic correction', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-interpretation-retry-'));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const configuration = defaultConfiguration();
  const source = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'Test' };
  const attempts = new Map<string, ModelAttempt>(), backoffs: number[] = [], reasons: unknown[] = [];
  let calls = 0;
  const models = {
    state: () => ({ configuration, catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }),
    attempt: async (id: string) => attempts.get(id),
    invoke: async (request: { id: string; model: string; retryReason?: string }): Promise<ModelAttempt> => {
      calls++; reasons.push(request.retryReason);
      const base = { id: request.id, model: request.model, startedAt: new Date().toISOString(), text: '',
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' as const } };
      const arguments_ = { consequences: [{ kind: 'reply', span: { start: 0, end: 4, quote: 'Test' }, text: 'Answer' }] };
      const result: ModelAttempt = calls === 2 ? { ...base, status: 'failed',
        failure: { code: 'invalid_tool', retryable: false, toolFailure: { kind: 'schema', tool: 'interpret_input', issues: [] } } }
        : calls < 4 ? { ...base, status: 'failed', failure: { code: 'connection_lost', retryable: true } }
          : { ...base, status: 'complete', tools: [{ id: 'reply', name: 'interpret_input', arguments: arguments_ }],
            continuation: { role: 'assistant', content: null, tool_calls: [{ id: 'reply', type: 'function',
              function: { name: 'interpret_input', arguments: JSON.stringify(arguments_) } }] } };
      attempts.set(request.id, result); return result;
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined,
    number => { backoffs.push(number); return 1; });
  try {
    await persistence.accept(source);
    let request = { ...parseModelRequest({ id: randomUUID(), model: configuration.selected, toolChoice: 'required',
      messages: [{ role: 'user', content: source.content }], tools: interpretationTools }), connectionFailures: 2 };
    await persistence.interpretation('prepare', source.commandId, request);
    for (let index = 1; index < 9; index++) {
      const next = { ...request, id: randomUUID() };
      await persistence.interpretation('continue', source.commandId, request.id, next); request = next;
    }
    interpreter.kick();
    const deadline = Date.now() + 5000;
    let handling;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(resolve => setTimeout(resolve, 10)); }
    while (['pending', 'interpreting'].includes(handling?.status ?? '') && Date.now() < deadline);
    assert.equal(handling?.status, 'handled');
    assert.equal(calls, 4);
    assert.deepEqual(backoffs, [3, 1]);
    assert.deepEqual(reasons, [undefined, 'connection', 'correction', 'connection']);
    assert.equal(handling.consequences.length, 1);
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
