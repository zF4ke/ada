import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitInterpretationContext } from '../apps/server/src/conversation/context-policy.ts';
import { planTaskContext } from '../apps/server/src/work/context-projection.ts';
import { conversationUsage } from '../apps/server/src/conversation/usage.ts';
import { parseModelRequest, type ChatMessage } from '../apps/server/src/models/request.ts';
import { estimatedModelInputTokens, modelInputSize, imageContextPolicy } from '../apps/server/src/models/input-size.ts';
import { TaskContextMeasurements } from '../apps/server/src/work/context-calibration.ts';

const image: ChatMessage = { role: 'user', content: [
  { type: 'text', text: 'Current screenshot.' },
  { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${'A'.repeat(2_740_000)}`, detail: 'high' } },
] };
const request = () => parseModelRequest({ id: '00000000-0000-0000-0000-000000000001', model: 'codex/gpt-6.1-sol',
  messages: [{ role: 'system', content: 'Keep the current source and image.' },
    { role: 'user', content: JSON.stringify({ currentSource: { commandId: 'source', content: 'Please check this screenshot.' },
      knowledge: { candidates: [], guidance: [] }, history: { items: [], nextCursor: null } }) }, image], tools: [] });

test('a multi-megabyte screenshot fits conversation context without changing its image or source', () => {
  const original = request(), before = JSON.stringify(original);
  const fitted = fitInterpretationContext(original, 32768, 2048);
  assert.deepEqual(fitted.messages.at(-1), image);
  assert.deepEqual(JSON.parse(fitted.messages[1]!.content as string).currentSource, JSON.parse(original.messages[1]!.content as string).currentSource);
  assert.equal(JSON.stringify(original), before);
});

test('task planning does not compact solely because an image has a large base64 payload', () => {
  const original = request();
  const plan = planTaskContext(original, { contextLength: 32768 }, { allowCompaction: true });
  assert.equal(plan.compact, false);
  if (!plan.compact) assert.deepEqual(plan.request.messages.at(-1), image);
});

test('context usage counts screenshots separately from encoded transfer bytes', () => {
  const original = request();
  const usage = conversationUsage(original.model, { contextLength: 32768 }, { commandId: 'source', active: true, request: original });
  assert.equal(usage.request?.counting, 'estimated');
  assert.ok(usage.request!.inputTokens < 10000);
});

test('encoded size and remote URLs do not change an image reserve, while multiple images accumulate', () => {
  const withUrl = (url: string) => ({ messages: [{ role: 'user' as const, content: [{ type: 'image_url' as const, image_url: { url, detail: 'high' as const } }] }] });
  const small = withUrl('data:image/png;base64,AAAA'), large = withUrl('data:image/png;base64,' + 'A'.repeat(2_740_000));
  assert.equal(estimatedModelInputTokens(small), estimatedModelInputTokens(large));
  assert.equal(estimatedModelInputTokens(small), estimatedModelInputTokens(withUrl('https://example.com/image.png')));
  const doubled = modelInputSize({ messages: [...small.messages, ...large.messages] });
  assert.equal(doubled.images, 2); assert.equal(doubled.imageTokens, imageContextPolicy.estimatedTokensPerImage * 2);
  assert.ok(estimatedModelInputTokens(large, .25) >= imageContextPolicy.estimatedTokensPerImage, 'Message calibration cannot discount image processing.');
});

test('real text pressure compacts around images and still rejects oversized mandatory text', () => {
  const original = request(), payload = JSON.parse(original.messages[1]!.content as string);
  payload.history.items = Array.from({ length: 10 }, (_, index) => ({ commandId: `past-${index}`, sequence: 100 - index, content: 'Retained history. '.repeat(10000) }));
  const expanded = { ...original, messages: original.messages.map((message, index) => index === 1 ? { ...message, content: JSON.stringify(payload) } : message) };
  const fitted = fitInterpretationContext(expanded, 32768, 2048);
  assert.ok(estimatedModelInputTokens(fitted) <= 32768 * .75);
  assert.ok(JSON.parse(fitted.messages[1]!.content as string).contextOmissions.length > 0);
  assert.deepEqual(fitted.messages.at(-1), image);
  assert.throws(() => fitInterpretationContext({ ...original, messages: [{ role: 'system', content: 'Instructions '.repeat(10000) }, ...original.messages.slice(1)] }, 32768, 2048), { code: 'input_limit' });
  assert.ok(estimatedModelInputTokens({ messages: [{ role: 'user', content: image.content && JSON.stringify(image.content) }] }) > 1_000_000,
    'Literal encoded image text is still text when it is not an image part.');
});

test('multimodal usage cannot teach the task estimator a base64 text ratio', () => {
  const original = request(), measurements = new TaskContextMeasurements();
  const scope = { model: original.model, messages: original.messages };
  measurements.record('task', scope, original, { id: original.id, model: original.model, status: 'complete', startedAt: 'fixture', text: '',
    usage: { inputTokens: 2000, outputTokens: 1, cost: 0, accounting: 'observed', inputScope: 'request' } }, 0);
  assert.equal(measurements.ratio('task', scope, 1), undefined);
});
