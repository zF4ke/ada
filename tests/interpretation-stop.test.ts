import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/configuration.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';
import type { Handling } from '../packages/protocol/src/interpretation.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';

const wait = async (ready: () => Promise<boolean> | boolean) => {
  const deadline = Date.now() + 5000;
  while (!await ready()) { assert.ok(Date.now() < deadline, 'The interpretation must settle'); await new Promise(resolve => setTimeout(resolve, 10)); }
};
const stopped = (handling: Handling | undefined) => Boolean(handling && 'stopped' in handling && handling.stopped);

for (const phase of ['pending', 'inference', 'late-result', 'retry-wait'] as const) {
  test(`Stop reply retains the source and fences later consequences: ${phase}`, async () => {
    const directory = await mkdtemp(join(tmpdir(), 'Ada reply stop '));
    let persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    const configuration = defaultConfiguration();
    const source = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'Reply to this message.' };
    let called = 0, signalSeen: AbortSignal | undefined, release: (() => void) | undefined;
    const models = {
      state: () => ({ configuration, catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }),
      attempt: async () => undefined,
      invoke: async (request: { id: string; model: string }, signal?: AbortSignal): Promise<ModelAttempt> => {
        called++; signalSeen = signal;
        if (phase === 'retry-wait') return { id: request.id, model: request.model, status: 'failed', startedAt: new Date().toISOString(), text: '',
          failure: { code: 'connection_lost', retryable: true }, usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' } };
        await new Promise<void>((resolve, reject) => {
          release = resolve;
          if (phase !== 'late-result') signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
        return { id: request.id, model: request.model, status: 'complete', startedAt: new Date().toISOString(), text: '',
          tools: [{ id: 'reply', name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'Late answer', span: { start: 0, end: source.content.length, quote: source.content } }] } }],
          continuation: { role: 'assistant', content: null, tool_calls: [{ id: 'reply', type: 'function', function: { name: 'interpret_input', arguments: '{}' } }] },
          usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' } };
      },
    };
    const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 60_000);
    try {
      await persistence.accept(source);
      if (phase !== 'pending') {
        interpreter.kick(); await wait(() => called > 0);
        if (phase === 'retry-wait') await wait(async () => Boolean((await persistence.interpretation('get', source.commandId))?.retryAt));
      }
      await interpreter.stop(source.commandId);
      assert.equal(stopped(await persistence.interpretation('get', source.commandId)), true);
      if (phase === 'inference' || phase === 'late-result') assert.equal(signalSeen?.aborted, true, 'Stop reaches the actual inference signal');
      release?.();
      await interpreter.close();
      const handling = await persistence.interpretation('get', source.commandId);
      assert.deepEqual(handling?.consequences, []); assert.deepEqual(handling?.taskIds, []);
      assert.equal((await persistence.snapshot()).messages[0]?.content, source.content);
      assert.equal(await persistence.interpretation('next'), undefined);
      await persistence.close(); persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
      assert.equal(stopped(await persistence.interpretation('get', source.commandId)), true);
      assert.equal(await persistence.interpretation('recoverConflicts'), 0, 'Restart must not automatically resume an owner Stop');
      await persistence.interpretation('retry', source.commandId);
      assert.equal(stopped(await persistence.interpretation('get', source.commandId)), false, 'Explicit retry can resume retained input');
      assert.equal((await persistence.interpretation('next'))?.commandId, source.commandId);
    } finally {
      release?.(); await interpreter.close(); await persistence.close();
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
}

test('stopping one reply releases the next saved source without stopping the interpreter', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada next reply '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const configuration = defaultConfiguration();
  const first = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'First' };
  const second = { ...first, commandId: randomUUID(), content: 'Second' };
  let calls = 0;
  const faults: unknown[] = [];
  const interpreter = new ConversationInterpreter(persistence, {
    state: () => ({ configuration, catalog: [], configured: true, embeddingMetadata: null, liveVerified: [] }), attempt: async () => undefined,
    invoke: async (raw, signal): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw);
      calls++;
      if (calls === 1) await new Promise<void>((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason), { once: true }));
      return { id: request.id, model: request.model, status: 'complete', startedAt: new Date().toISOString(), text: '',
        tools: [{ id: 'finish', name: 'interpret_input', arguments: { consequences: [] } }],
        continuation: { role: 'assistant', content: null, tool_calls: [{ id: 'finish', type: 'function', function: { name: 'interpret_input', arguments: '{"consequences":[]}' } }] },
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' } };
    },
  }, { refresh: async () => {} });
  interpreter.on('fault', error => faults.push(error));
  try {
    await persistence.accept(first); await persistence.accept(second); interpreter.kick();
    await wait(() => calls === 1); await interpreter.stop(first.commandId);
    await wait(async () => (await persistence.interpretation('get', second.commandId))?.status === 'handled');
    assert.equal(calls, 2); assert.deepEqual(faults, []);
    const revision = (await persistence.interpretation('get', second.commandId))!.revision;
    await interpreter.stop(second.commandId);
    assert.equal((await persistence.interpretation('get', second.commandId))!.revision, revision, 'Completed interpretation stays complete');
  } finally { await interpreter.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
