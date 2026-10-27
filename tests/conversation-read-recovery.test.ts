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
      const call = calls === 1 || !recover ? { id: 'read', name: 'inspect_knowledge', arguments: { recordId: record.recordId, revisionId: record.revisionId, start: 16000, end: 16001 } }
        : { id: 'answer', name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'The requested passage started beyond the end of the source.', span: { start: 0, end: source.content.length, quote: source.content } }] } };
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

for (const recover of [true, false]) test(`an irreducible read preview lets the actor narrow its lookup with bounded retries, recovery=${recover}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-preview-recovery-'));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const configuration = defaultConfiguration();
  const source = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'Inspect the retained source and explain it.' };
  const record = await persistence.knowledge('capture', { id: randomUUID(), causeId: source.commandId, source: { kind: 'source', origin: 'observation', text: 'A small source with an exact inspection path.' } });
  const knowledge = persistence.knowledge.bind(persistence);
  persistence.knowledge = new Proxy(knowledge, { apply(target, receiver, args) {
    if (args[0] === 'inspectPassage' && args[3] === undefined) return Promise.resolve({ recordId: record.recordId, revisionId: record.revisionId, unpreviewableMetadata: 'x'.repeat(40000) });
    return Reflect.apply(target, receiver, args);
  } });
  let calls = 0;
  const models = {
    state: () => ({ configuration, catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }), attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      if (calls === 2 || !recover && calls > 1) {
        const feedback = JSON.parse(request.messages.filter(message => message.role === 'tool').at(-1)!.content as string);
        assert.equal(feedback.error.code, 'result_too_large'); assert.equal(feedback.error.tool, 'inspect_knowledge');
        assert.equal(feedback.recordId, record.recordId);
      }
      const call = calls === 1 || !recover ? { id: `read-${calls}`, name: 'inspect_knowledge', arguments: { recordId: record.recordId, revisionId: record.revisionId } }
        : calls === 2 ? { id: 'narrow', name: 'inspect_knowledge', arguments: { recordId: record.recordId, revisionId: record.revisionId, start: 0, end: 10 } }
        : { id: 'answer', name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'The narrower read succeeded.', span: { start: 0, end: source.content.length, quote: source.content } }] } };
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '', tools: [call],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.arguments) } }] },
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} });
  try {
    await persistence.accept(source); interpreter.kick(); const deadline = Date.now() + 5000;
    let handling;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(done => setTimeout(done, 10)); }
    while ((handling?.status === 'pending' || handling?.status === 'interpreting') && Date.now() < deadline);
    assert.equal(handling?.status, recover ? 'handled' : 'failed'); assert.equal(calls, recover ? 3 : modelRepairPolicy.maximumConsecutiveRepairs + 1);
    assert.deepEqual(handling.taskIds, []);
    if (!recover) assert.match(handling.error!, /smaller page/);
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
