import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Persistence } from '../apps/server/src/persistence.ts';
import { contextPressure } from '../apps/server/src/work/context.ts';
import { loadedLocalRuntime } from './fixtures/loaded-local-runtime.ts';

test('local usage frames explicitly identify single-request input token measurements', async () => {
  const local = loadedLocalRuntime(async () => new Response([
    { id: 'context-measurement', choices: [{ index: 0, delta: { content: 'Measured' }, finish_reason: 'stop' }] },
    { choices: [], usage: { prompt_tokens: 17331, completion_tokens: 20 } },
  ].map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }), 'test');
  const observations: { inputTokens: number | null; inputScope?: string }[] = [];
  for await (const event of local.chat({ baseUrl: 'http://127.0.0.1:1234/v1', model: 'test', contextLength: 32768, maxOutputTokens: 2048, images: false },
    { messages: [{ role: 'user', content: 'Measure this request' }] }, new AbortController().signal)) {
    if (event.kind === 'usage') observations.push(event.usage);
  }
  assert.ok(observations.some(observation => observation.inputTokens === 17331 && observation.inputScope === 'request'));
  assert.ok(observations.filter(observation => observation.inputTokens === null).every(observation => observation.inputScope === undefined));
});

test('persisted single-request token observations prevent unnecessary local context compaction', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada context usage '));
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  try {
    const taskId = randomUUID();
    await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId, goal: 'Measure context pressure', model: 'local/model' });
    const claim = (await persistence.work('claim'))!;
    const request = { messages: [{ role: 'user' as const, content: '' }], tools: [] };
    request.messages[0]!.content = 'x'.repeat(72494 - Buffer.byteLength(JSON.stringify(request)));
    assert.equal(Buffer.byteLength(JSON.stringify(request)), 72494);
    const admitted = await persistence.work('admit', claim, { id: randomUUID(), effectKey: 'model:measured', adapter: 'model', request, resources: [] }, randomUUID());
    await persistence.work('observe', { id: randomUUID(), attemptId: admitted.attempt.id, outcome: 'succeeded', released: true,
      result: { usage: { inputTokens: 17331, inputScope: 'request' } } });
    const observations = await persistence.work('contextUsage', taskId);
    assert.deepEqual(observations, [{ bytes: 72494, tokens: 17331, scope: 'request' }]);
    assert.equal(contextPressure(request, 32768, []), true);
    assert.equal(contextPressure(request, 32768, observations), false);
  } finally { await persistence.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('persisted unscoped or cumulative billing observations cannot calibrate request context size', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada unscoped context usage '));
  const persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  try {
    const taskId = randomUUID();
    await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId, goal: 'Retain unscoped billing', model: 'fixture' });
    const claim = (await persistence.work('claim'))!;
    const request = { messages: [{ role: 'user' as const, content: 'x'.repeat(20000) }], tools: [] };
    for (const [index, usage] of [{ inputTokens: 346291 }, { inputTokens: 346291, inputScope: 'cumulative' }].entries()) {
      const admitted = await persistence.work('admit', claim, { id: randomUUID(), effectKey: `model:unscoped-${index}`, adapter: 'model', request, resources: [] }, randomUUID());
      await persistence.work('observe', { id: randomUUID(), attemptId: admitted.attempt.id, outcome: 'succeeded', released: true, result: { usage } });
    }
    const observations = await persistence.work('contextUsage', taskId);
    assert.equal(observations.length, 2);
    assert.ok(observations.every(observation => observation.scope !== 'request'));
    assert.equal(contextPressure(request, 32768, observations), false);
  } finally { await persistence.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
