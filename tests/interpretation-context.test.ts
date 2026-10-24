import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter, interpretationTools } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/service.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

for (const { rejectFirst, explicitOutput, irreducible } of [{ rejectFirst: false }, { rejectFirst: true }, { rejectFirst: true, explicitOutput: 128 }, { rejectFirst: true, irreducible: true }]) test(`local interpretation bounds context and recovers with its requested output reserve: ${rejectFirst}/${explicitOutput ?? 'default'}${irreducible ? '/irreducible' : ''}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada interpretation context '));
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const source = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'Hello Ada.' };
  const currentSource = { commandId: source.commandId, content: source.content, receivedAt: new Date().toISOString() };
  const configuration = { ...defaultConfiguration(), selected: 'local/model', local: {
    baseUrl: 'http://127.0.0.1:1234/v1', model: 'fixture', contextLength: 32768, maxOutputTokens: 2048, images: false,
  } };
  const sizes: number[] = [];
  const models = {
    state: () => ({ configured: true, configuration, catalog: [], embeddingMetadata: null, liveVerified: [] }),
    contextWindow: async () => 32768,
    contextLimits: async () => ({ contextLength: 32768, maxOutputTokens: explicitOutput ? 32700 : 2048 }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw);
      assert.equal(request.generation?.maxOutputTokens, explicitOutput, 'Recovery retains the explicit allowance and adds no default ceiling.');
      const bytes = Buffer.byteLength(JSON.stringify({ messages: request.messages, tools: request.tools }));
      sizes.push(bytes);
      assert.deepEqual(JSON.parse(request.messages[1]!.content as string).currentSource, currentSource);
      const base = { id: request.id, model: request.model, startedAt: new Date().toISOString(), text: '',
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' as const } };
      if (bytes > 49152 || rejectFirst && sizes.length === 1) return { ...base, status: 'failed',
        failure: { code: bytes > 49152 ? 'provider_error' : 'input_limit', retryable: false }, error: 'Local context exceeded.' };
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'Hello.', span: { start: 0, end: source.content.length, quote: source.content } }] } };
      return { ...base, status: 'complete', tools: [tool], continuation: { role: 'assistant', content: null,
        tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 1);
  try {
    await persistence.accept(source);
    await persistence.interpretation('prepare', source.commandId, parseModelRequest({ id: randomUUID(), model: 'local/model', toolChoice: 'required',
      ...(explicitOutput ? { generation: { maxOutputTokens: explicitOutput } } : {}),
      messages: [{ role: 'system', content: 'Interpret this exact source. '.repeat(400) }, { role: 'user', content: JSON.stringify({ currentSource,
        history: { items: Array.from({ length: irreducible ? 0 : 12 }, (_, sequence) => ({ commandId: randomUUID(), sequence, content: 'Old evidence. '.repeat(100) })), nextCursor: 10, direction: 'before' },
        tasks: [], holds: [], knowledge: { guidance: [], candidates: [] }, followUps: { items: [], nextCursor: null, direction: 'after' } }) }], tools: interpretationTools }));
    interpreter.kick();
    const deadline = Date.now() + 5000;
    let handling;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(resolve => setTimeout(resolve, 10)); }
    while (handling?.status === 'interpreting' && Date.now() < deadline);
    if (irreducible) {
      assert.equal(handling?.status, 'failed'); assert.equal(sizes.length, 1);
      assert.match(handling?.error ?? '', /No optional context remains.*larger context/);
      return;
    }
    assert.equal(handling?.status, 'handled', handling?.error);
    assert.ok(sizes.every(bytes => bytes <= 49152));
    assert.equal(sizes.length, rejectFirst ? 2 : 1);
    if (rejectFirst) assert.ok(sizes[1]! < sizes[0]!, 'Rejected input must shrink before retry.');
    assert.equal(handling.consequences.length, 1);
  } finally {
    await interpreter.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
