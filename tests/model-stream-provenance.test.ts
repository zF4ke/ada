import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readChatCompletions } from '../apps/server/src/models/chat-completions-stream.ts';
import { compileToolValidators } from '../apps/server/src/models/tool-proposals.ts';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';

async function read(models: (string | undefined)[]) {
  const frames = models.map((model, index) => ({ id: 'synthetic', ...(model ? { model } : {}), choices: [{ index: 0,
    delta: { content: index === 0 ? '4' : '' }, finish_reason: index === models.length - 1 ? 'stop' : null }] }));
  const body = new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n').body!;
  const events: ModelStreamEvent[] = [];
  for await (const event of readChatCompletions(body, new AbortController().signal, { validators: compileToolValidators([]), disconnectedMessage: 'Synthetic stream ended.' })) events.push(event);
  return events;
}

test('routed completions retain the observed physical model without inferring it from the requested alias', async () => {
  const events = await read(['physical/free-model', 'physical/free-model']);
  const result = events.at(-1); assert.equal(result?.kind, 'result');
  if (result?.kind === 'result') assert.equal(result.servedModel, 'physical/free-model');
  const absent = (await read([undefined])).at(-1);
  if (absent?.kind === 'result') assert.equal(absent.servedModel, undefined);
});

test('a serving-model identity change within one stream is rejected', async () => {
  await assert.rejects(read(['first/free-model', 'second/free-model']), /changed model identity/);
});
