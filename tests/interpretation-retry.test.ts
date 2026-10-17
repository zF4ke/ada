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
import { ModelError } from '../apps/server/src/models/json.ts';

test('pending conversation exposes the selected provider error even before an attempt can start', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada pending quota ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const configuration = { ...defaultConfiguration(), selected: 'codex/gpt-6.1-sol' }, id = randomUUID();
  const models = { state: () => ({ configuration, catalog: [], configured: false, embeddingMetadata: null, liveVerified: [], codex: { available: false, usedPercent: 100, error: 'Your Codex allowance is currently exhausted.' } }),
    async attempt() { return undefined; }, async invoke(): Promise<ModelAttempt> { throw new Error('Unavailable connection must not run inference.'); } };
  const interpreter = new ConversationInterpreter(persistence, models, { async refresh() {} });
  try {
    await persistence.accept({ version: 1, commandId: id, conversationId: 'main', content: 'Retain this pending input.' });
    const progress = await interpreter.progress(); assert.equal(progress[0]?.commandId, id);
    assert.equal(progress[0]?.failure?.message, 'Your Codex allowance is currently exhausted.');
    assert.equal((await persistence.interpretation('get', id))?.status, 'pending');
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

test('conversation retries a Codex quota admission failure without losing the input', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada conversation quota ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const configuration = defaultConfiguration(), attempts = new Map<string, ModelAttempt>(), reasons: unknown[] = []; let calls = 0;
  const source = { version: 1 as const, commandId: randomUUID(), conversationId: 'main' as const, content: 'Test' };
  const models = { state: () => ({ configuration, catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }), async attempt(id: string) { return attempts.get(id); },
    async invoke(raw: unknown): Promise<ModelAttempt> {
      const request = parseModelRequest(raw); reasons.push((raw as { retryReason?: string }).retryReason);
      if (++calls === 1) throw new ModelError('codex_usageLimitExceeded', 'Your Codex allowance is currently exhausted.', true, 1);
      const args = { consequences: [{ kind: 'reply', span: { start: 0, end: 4, quote: 'Test' }, text: 'Recovered.' }] }, id = randomUUID();
      const result: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: '',
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' }, tools: [{ id, name: 'interpret_input', arguments: args }],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id, type: 'function', function: { name: 'interpret_input', arguments: JSON.stringify(args) } }] } };
      attempts.set(request.id, result); return result;
    } };
  const interpreter = new ConversationInterpreter(persistence, models, { async refresh() {} }, undefined, undefined, () => 1);
  try {
    await persistence.accept(source); interpreter.kick(); const deadline = Date.now() + 5000;
    let handling;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(done => setTimeout(done, 10)); }
    while (['pending', 'interpreting'].includes(handling?.status ?? '') && Date.now() < deadline);
    assert.equal(handling?.status, 'handled'); assert.equal(calls, 2); assert.deepEqual(reasons, [undefined, 'rate_limited']);
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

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
