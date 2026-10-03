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
import { modelRepairPolicy } from '../apps/server/src/models/repair-policy.ts';

for (const failure of ['missing-tools', 'invalid-tools', 'restarted-repair', 'transient-then-missing'] as const) {
  test(`interpretation repair stops unusable output without losing input: ${failure}`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'ada-interpretation-repair-'));
    const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const configuration = defaultConfiguration(), attempts = new Map<string, ModelAttempt>();
    const source = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'Keep this exact request for a later retry.' };
    let calls = 0;
    const models = {
      state: () => ({ configuration, catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }),
      attempt: async (id: string) => attempts.get(id),
      invoke: async (request: { id: string; model: string }) => {
        calls++;
        const transient = failure === 'transient-then-missing' && calls <= 4;
        const invalid = failure === 'invalid-tools';
        const result: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(),
          status: transient || invalid ? 'failed' : 'complete', text: '', tools: [],
          usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' },
          ...(transient ? { failure: { code: 'connection_lost', retryable: true } } : invalid ? {
            failure: { code: 'invalid_tool', retryable: false, toolFailure: { kind: 'schema', tool: 'interpret_input', issues: [] } },
          } : {}) };
        attempts.set(request.id, result); return result;
      },
    };
    const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 1);
    try {
      await persistence.accept(source);
      if (failure === 'restarted-repair') {
        const prepared = { ...parseModelRequest({ id: randomUUID(), model: configuration.selected, toolChoice: 'required',
          messages: [{ role: 'user', content: source.content }], tools: interpretationTools }), semanticRepairs: 2 };
        await persistence.interpretation('prepare', source.commandId, prepared);
        assert.equal((await persistence.interpretation('next'))?.request?.semanticRepairs, 2);
      }
      interpreter.kick();
      const deadline = Date.now() + 5000;
      let handling;
      do { handling = await persistence.interpretation('get', source.commandId); await new Promise(resolve => setTimeout(resolve, 10)); }
      while (handling?.status !== 'failed' && Date.now() < deadline);
      assert.equal(handling?.status, 'failed'); assert.match(handling.error ?? '', /correction calls/);
      const prior = failure === 'restarted-repair' ? 2 : 0, transient = failure === 'transient-then-missing' ? 4 : 0;
      assert.equal(calls, 1 + modelRepairPolicy.maximumConsecutiveRepairs - prior + transient);
      assert.deepEqual(handling.consequences, []); assert.deepEqual(handling.taskIds, []);
      assert.equal((await persistence.interpretation('history', source.commandId, '', undefined, 'after')).items.length, 0);
      assert.equal((await persistence.snapshot()).messages[0]?.content, source.content);
    } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
  });
}
