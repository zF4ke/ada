import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/configuration.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import { modelRepairPolicy } from '../apps/server/src/models/repair-policy.ts';

for (const recover of [true, false]) test(`a rejected conversation read retains precise feedback without starting a task, recovery=${recover}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-conversation-read-'));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const configuration = defaultConfiguration();
  const source = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'What happened?' };
  const record = await persistence.knowledge('capture', { id: randomUUID(), causeId: source.commandId,
    source: { kind: 'source', origin: 'observation', text: 'An observed result.' } });
  let calls = 0;
  const models = {
    state: () => ({ configuration, catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      if (calls > 1) {
        const receipt = request.messages.find(message => message.role === 'tool' && message.tool_call_id === 'read');
        assert.ok(receipt && typeof receipt.content === 'string');
        const failure = JSON.parse(receipt.content).error;
        assert.equal(failure.code, 'invalid_input');
        assert.match(failure.message, /passage offsets/);
        assert.equal(failure.tool, 'inspect_knowledge');
      }
      const call = calls === 1 || !recover ? { id: 'read', name: 'inspect_knowledge', arguments: { recordId: record.recordId, revisionId: record.revisionId, start: 0, end: 16000 } }
        : { id: 'answer', name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'The source was shorter than the requested range.', span: { start: 0, end: source.content.length, quote: source.content } }] } };
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '', tools: [call],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] },
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} });
  try {
    await persistence.accept(source); interpreter.kick();
    const deadline = Date.now() + 5000;
    let handling;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(resolve => setTimeout(resolve, 10)); }
    while ((handling?.status === 'pending' || handling?.status === 'interpreting') && Date.now() < deadline);
    assert.equal(handling?.status, recover ? 'handled' : 'failed', `Expected recoverable read feedback, got ${handling?.error}`);
    assert.equal(calls, recover ? 2 : modelRepairPolicy.maximumConsecutiveRepairs + 1); assert.deepEqual(handling.taskIds, []);
    if (!recover) {
      assert.match(handling.error!, /This source has 19 UTF-16 units/);
      const diagnostics = await persistence.interpretation('diagnostics', source.commandId);
      assert.equal(diagnostics.items[0]?.commandId, source.commandId);
      assert.equal(diagnostics.items[0]?.detailRetained, true);
      assert.match(diagnostics.items[0]!.error, /inspect_knowledge/);
    }
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
