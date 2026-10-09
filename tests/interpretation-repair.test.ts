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
import { compileToolValidators, validateToolProposals } from '../apps/server/src/models/tool-proposals.ts';
import { ToolProposalError } from '../apps/server/src/models/json.ts';

for (const priorAttempts of [0, 9]) test(`native consequence correction runs immediately and commits once after ${priorAttempts} prior attempts`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-interpretation-repair-'));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const configuration = defaultConfiguration(), validators = compileToolValidators(interpretationTools);
  const source = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'Test' };
  let calls = 0;
  const models = {
    state: () => ({ configuration, catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      const result = { id: request.id, model: request.model, startedAt: new Date().toISOString(), text: '',
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' as const } };
      const span = { start: 0, end: 4, quote: 'Test' };
      const arguments_ = { consequences: [{ kind: 'reply', span, ...(calls === 1 ? { meaning: 'Answer' } : { text: 'Answer' }) }] };
      const call = { id: 'native-call', name: 'interpret_input', arguments: JSON.stringify(arguments_) };
      try {
        if (calls > 1) {
          const rejected = request.messages.find(message => message.role === 'assistant' && message.tool_calls?.[0]?.id === 'native-call');
          assert.equal(rejected?.tool_calls?.[0]?.function.arguments, JSON.stringify({ consequences: [{ kind: 'reply', span, meaning: 'Answer' }] }));
          const receipt = request.messages.find(message => message.role === 'tool' && message.tool_call_id === 'native-call');
          assert.ok(receipt && typeof receipt.content === 'string');
          assert.equal(JSON.parse(receipt.content).error.code, 'invalid_tool');
          const diagnostic = request.messages.find(message => message.role === 'user' && typeof message.content === 'string' && message.content.includes('toolValidationFailure'));
          assert.ok(diagnostic && typeof diagnostic.content === 'string');
          const issues = JSON.parse(diagnostic.content).toolValidationFailure.issues as { message: string }[];
          assert.ok(issues.some(issue => issue.message.includes("'text'")));
          assert.ok(issues.every(issue => !issue.message.includes("'meaning'")));
        }
        const tools = validateToolProposals([call], 'tool_calls', '', validators);
        return { ...result, status: 'complete', tools, continuation: { role: 'assistant', content: null,
          tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }] } };
      } catch (error) {
        if (!(error instanceof ToolProposalError)) throw error;
        return { ...result, status: 'failed', failure: { code: 'invalid_tool', retryable: false, toolFailure: error.toolFailure },
          continuation: { role: 'assistant', content: null, tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }] } };
      }
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined,
    () => { assert.fail('A schema correction must not use connection backoff.'); });
  try {
    await persistence.accept(source);
    if (priorAttempts) {
      let request = parseModelRequest({ id: randomUUID(), model: configuration.selected, toolChoice: 'required',
        messages: [{ role: 'user', content: source.content }], tools: interpretationTools });
      await persistence.interpretation('prepare', source.commandId, request);
      for (let index = 1; index < priorAttempts; index++) {
        const next = { ...request, id: randomUUID() };
        await persistence.interpretation('continue', source.commandId, request.id, next);
        request = next;
      }
    }
    interpreter.kick();
    const deadline = Date.now() + 5000;
    let handling;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(resolve => setTimeout(resolve, 10)); }
    while ((handling?.status === 'pending' || handling?.status === 'interpreting') && Date.now() < deadline);
    assert.equal(handling?.status, 'handled'); assert.equal(calls, 2);
    assert.deepEqual(handling.taskIds, []); assert.deepEqual(handling.knowledgeIds ?? [], []);
    assert.equal(handling.consequences.length, 1); assert.equal(handling.consequences[0]?.kind, 'reply');
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

for (const assignment of ['missing-index', 'reply-index'] as const) test(`semantic knowledge correction forwards worker detail and binds the statement to its note: ${assignment}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-interpretation-repair-'));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const configuration = defaultConfiguration(), validators = compileToolValidators(interpretationTools);
  const source = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'I prefer compact replies.' };
  let calls = 0;
  const models = {
    state: () => ({ configuration, catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw); calls++;
      const retained = (await persistence.knowledge('input', source.commandId))!;
      assert.equal(retained.interpretations.length, 0, 'Rejected proposals must not write memory.');
      if (calls > 1) {
        const diagnostic = request.messages.find(message => message.role === 'user' && typeof message.content === 'string' && message.content.includes('toolValidationFailure'));
        assert.ok(diagnostic && typeof diagnostic.content === 'string');
        const failure = JSON.parse(diagnostic.content).toolValidationFailure;
        assert.equal(failure.message, assignment === 'missing-index' ? 'Every statement interpretation must identify its note or tentative consequence.' : 'A note needs one statement interpretation.');
        assert.deepEqual(failure.noteConsequences, [{ consequenceIndex: 0, kind: 'note' }]);
        assert.deepEqual(failure.statementAssignments, [{ knowledgeIndex: 0, consequenceIndex: assignment === 'missing-index' ? null : 1 }]);
        assert.equal(failure.rejected, undefined, 'Do not repeat private source and rejected text in corrections.');
      }
      const span = { start: 0, end: source.content.length, quote: source.content };
      const arguments_ = { consequences: [{ kind: 'note', span, meaning: source.content }, { kind: 'reply', span, text: 'Saved.' }], knowledge: [{
        ...(calls > 1 ? { consequenceIndex: 0 } : assignment === 'reply-index' ? { consequenceIndex: 1 } : {}), content: { kind: 'statement', mode: 'preference', text: source.content, uncertainty: 'asserted',
          scope: { mode: 'global', basis: 'explicit', description: '', entities: [] } },
        links: [{ recordId: retained.source.recordId, revisionId: retained.source.revisionId, role: 'derived_from', span }],
      }] };
      const call = { id: 'native-call', name: 'interpret_input', arguments: JSON.stringify(arguments_) };
      const tools = validateToolProposals([call], 'tool_calls', '', validators);
      return { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '', tools,
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' }, continuation: { role: 'assistant', content: null,
          tool_calls: [{ id: call.id, type: 'function', function: { name: call.name, arguments: call.arguments } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 1);
  try {
    await persistence.accept(source); interpreter.kick();
    const deadline = Date.now() + 5000;
    let handling;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(resolve => setTimeout(resolve, 10)); }
    while ((handling?.status === 'pending' || handling?.status === 'interpreting') && Date.now() < deadline);
    assert.equal(handling?.status, 'handled'); assert.equal(calls, 2);
    assert.equal((await persistence.knowledge('input', source.commandId))?.interpretations.length, 1);
    assert.deepEqual(handling.taskIds, []); assert.equal(handling.consequences.length, 2);
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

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
