import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationInterpreter } from '../apps/server/src/conversation/interpreter.ts';
import { defaultConfiguration } from '../apps/server/src/models/service.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import type { ModelAttempt } from '../packages/protocol/src/models.ts';

test('conversation task context includes owner work without presenting automatic memory review as an assignment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada task context '));
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const source = { version: 1 as const, conversationId: 'main' as const, commandId: randomUUID(), content: 'Hello Ada.' };
  const ownerTaskId = randomUUID();
  let taskContext: { id: string; goal: string }[] | undefined;
  let reviewTaskId: string | undefined, reviewProgress: { purpose?: string; status?: string } | undefined;
  const configuration = { ...defaultConfiguration(), selected: 'fixture' };
  const models = {
    state: () => ({ configured: true, configuration, catalog: [], embeddingMetadata: null, liveVerified: [] }),
    attempt: async () => undefined,
    invoke: async (raw: unknown): Promise<ModelAttempt> => {
      const request = parseModelRequest(raw);
      taskContext = JSON.parse(request.messages[1]!.content as string).tasks;
      const last = request.messages.at(-1);
      if (last?.role === 'tool') reviewProgress = JSON.parse(last.content as string);
      const tool = last?.role === 'tool'
        ? { id: randomUUID(), name: 'interpret_input', arguments: { consequences: [{ kind: 'reply', text: 'Hello.',
          span: { start: 0, end: source.content.length, quote: source.content } }] } }
        : { id: randomUUID(), name: 'inspect_task_progress', arguments: { taskId: reviewTaskId } };
      return { id: request.id, model: request.model, status: 'complete', startedAt: new Date().toISOString(), text: '', tools: [tool],
        usage: { inputTokens: null, outputTokens: null, cost: 0, accounting: 'observed' }, continuation: { role: 'assistant', content: null,
          tool_calls: [{ id: tool.id, type: 'function', function: { name: tool.name, arguments: JSON.stringify(tool.arguments) } }] } };
    },
  };
  const interpreter = new ConversationInterpreter(persistence, models, { refresh: async () => {} }, undefined, undefined, () => 1);
  try {
    await persistence.accept(source);
    const review = await persistence.reviews('schedule', 'fixture');
    assert.equal(review?.purpose, 'memory-review');
    reviewTaskId = review!.id;
    await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId: ownerTaskId, model: 'fixture', goal: 'Review the owner-requested document.' });
    interpreter.kick();
    const deadline = Date.now() + 5000;
    let handling;
    do { handling = await persistence.interpretation('get', source.commandId); await new Promise(resolve => setTimeout(resolve, 10)); }
    while ((!handling || handling.status === 'pending' || handling.status === 'interpreting') && Date.now() < deadline);
    assert.equal(handling?.status, 'handled', handling?.error);
    assert.deepEqual(taskContext?.map(task => task.id), [ownerTaskId], 'Automatic memory reviews must not appear as owner assignments.');
    assert.equal(reviewProgress?.purpose, 'memory-review', 'Explicit background task inspection must retain its origin.');
    assert.equal(reviewProgress?.status, review!.status, 'Progress must retain the actual task state.');
    assert.equal((await persistence.work('task', review!.id))?.purpose, 'memory-review', 'Projection must keep background review work intact.');
  } finally {
    await interpreter.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
