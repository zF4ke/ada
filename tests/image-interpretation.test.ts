import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/service.ts';
import { parseModelRequest, type ChatMessage } from '../apps/server/src/models/request.ts';
import { estimatedModelInputTokens } from '../apps/server/src/models/input-size.ts';
import { interpretationTools } from '../apps/server/src/conversation/tools.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

for (const rejectFirst of [false, true]) test(`screenshot interpretation projects history and completes after context recovery: ${rejectFirst}`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada image interpretation ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const source = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'Please check this screenshot.' };
  const currentSource = { commandId: source.commandId, content: source.content };
  const image: ChatMessage = { role: 'user', content: [{ type: 'text', text: 'Attached screenshot.' },
    { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + 'A'.repeat(2_740_000), detail: 'high' } }] };
  const estimates: number[] = [], configuration = { ...defaultConfiguration(), selected: 'codex/gpt-6.1-sol' };
  const models = {
    state: () => ({ configured: true, configuration, catalog: [], embeddingMetadata: null, liveVerified: [] }),
    contextLimits: async () => ({ contextLength: 32768 }), attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw), tokens = estimatedModelInputTokens(request);
      assert.equal(request.generation, undefined, 'Compaction adds no generation ceiling.');
      assert.deepEqual(request.messages.at(-1), image);
      const context = JSON.parse(request.messages[1]!.content as string);
      assert.deepEqual(context.currentSource, currentSource);
      assert.ok(context.contextOmissions.length > 0);
      assert.ok(tokens <= 32768 * .75);
      estimates.push(tokens);
      const base = { id: request.id, model: request.model, startedAt: new Date().toISOString(), text: '',
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' as const } };
      if (rejectFirst && estimates.length === 1) return { ...base, status: 'failed', error: 'Synthetic provider rejected its input.',
        failure: { code: 'input_limit', retryable: false } };
      const tool = { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'Screenshot received.',
        span: { start: 0, end: source.content.length, quote: source.content } }] } };
      return { ...base, status: 'complete', tools: [tool], continuation: { role: 'assistant', content: null,
        tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 1);
  try {
    await persistence.accept(source);
    await persistence.interpretation('prepare', source.commandId, parseModelRequest({ id: randomUUID(), model: configuration.selected, toolChoice: 'required',
      messages: [{ role: 'system', content: 'Interpret the source and attached screenshot.' },
        { role: 'user', content: JSON.stringify({ currentSource, knowledge: { candidates: [], guidance: [] }, tasks: [], holds: [],
          history: { direction: 'before', nextCursor: null, items: Array.from({ length: 12 }, (_, index) => ({ commandId: randomUUID(), sequence: 100 - index,
            content: 'Original historical material. '.repeat(200) })) } }) }, image], tools: interpretationTools }));
    interpreter.kick();
    let handling;
    const deadline = Date.now() + 5000;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(resolve => setTimeout(resolve, 10)); }
    while (handling?.status === 'interpreting' && Date.now() < deadline);
    assert.equal(handling?.status, 'handled', handling?.error);
    assert.equal(estimates.length, rejectFirst ? 2 : 1);
    if (rejectFirst) assert.ok(estimates[1]! < estimates[0]!, 'Recovery shrinks text context without dropping the image.');
    assert.equal(handling.consequences.length, 1);
  } finally {
    await interpreter.close(); await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
