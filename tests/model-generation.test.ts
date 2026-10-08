import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { routeGeneration } from '../apps/server/src/models/generation-policy.ts';
import { AttemptProgress } from '../apps/server/src/models/attempt-progress.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { OpenRouter } from '../apps/server/src/models/openrouter.ts';
import { progressStream } from '../apps/server/src/models/progress-stream.ts';
import { defaultConfiguration, validateConfiguration } from '../apps/server/src/models/configuration.ts';
import { modelChoices, modelReasoningEfforts } from '../packages/protocol/src/models.ts';
import { modelReasoningEffortsFor } from '../packages/protocol/src/models.ts';
import type { ModelAttempt, ModelMetadata, ModelRoute } from '../packages/protocol/src/models.ts';

const route: ModelRoute = { model: 'fixture/model', charging: 'paid', providers: ['fixture'] };
const metadata: ModelMetadata = { id: route.model, name: 'Fixture', observedAt: new Date().toISOString(), modalities: ['text'], intelligence: null,
  endpoints: [{ provider: 'fixture', name: 'Fixture', contextLength: 32768, maxOutputTokens: 4096, parameters: ['tools'], price: { input: 1, output: 1, baseFree: false, other: {} } }] };

test('generation stays at provider defaults without owner settings or explicit limits', () => {
  assert.equal(routeGeneration(undefined, metadata, route), undefined);
  assert.equal(routeGeneration({}, metadata, route), undefined);
  assert.deepEqual(routeGeneration({ maxOutputTokens: 8192 }, metadata, route), { maxOutputTokens: 4096 });
});

test('cloud reasoning settings persist every accepted effort without replacing Codex effort', () => {
  for (const reasoningEffort of modelReasoningEfforts) {
    const configuration = validateConfiguration({ ...defaultConfiguration(), routes: [...defaultConfiguration().routes,
      { model: modelChoices[1].id, charging: 'paid', providers: ['fixture'], reasoningEffort },
      { model: 'codex/gpt-6.1-sol', charging: 'subscription', providers: ['codex'], effort: 'high' }] });
    assert.equal(configuration.routes[1]?.reasoningEffort, reasoningEffort);
    assert.equal(configuration.routes[2]?.effort, 'high');
  }
  assert.throws(() => validateConfiguration({ ...defaultConfiguration(), routes: [{ ...defaultConfiguration().routes[0], reasoningEffort: 'low' }] }), /explicit provider route/);
});

test('owner reasoning choices apply without any request generation across purposes', () => {
  const reasoning = structuredClone(metadata);
  reasoning.reasoning = { supportedEfforts: ['max', 'high', 'low', 'none'] };
  reasoning.endpoints[0]!.parameters.push('reasoning', 'reasoning_effort');
  for (const reasoningEffort of ['max', 'high', 'low', 'none'] as const) {
    assert.deepEqual(routeGeneration(undefined, reasoning, { ...route, reasoningEffort }), { reasoningEffort });
  }
  assert.deepEqual(routeGeneration({ reasoningEffort: 'low' }, reasoning, { ...route, reasoningEffort: 'max' }), { reasoningEffort: 'max' });
  assert.throws(() => routeGeneration(undefined, reasoning, { ...route, reasoningEffort: 'medium' }), /do not advertise/);
  assert.throws(() => routeGeneration(undefined, metadata, { ...route, reasoningEffort: 'low' }), /do not advertise/);
  reasoning.endpoints.push({ ...reasoning.endpoints[0]!, provider: 'other', parameters: ['tools'] });
  assert.throws(() => routeGeneration(undefined, reasoning, { ...route, providers: ['fixture', 'other'], reasoningEffort: 'low' }), /do not advertise/);
});

test('generation validation permits reasoning without a ceiling and rejects invalid explicit limits', () => {
  const request = { id: randomUUID(), model: route.model, messages: [{ role: 'user', content: 'Hello' }] };
  assert.equal(parseModelRequest(request).generation, undefined);
  assert.deepEqual(parseModelRequest({ ...request, generation: { reasoningEffort: 'max' } }).generation, { reasoningEffort: 'max' });
  assert.deepEqual(parseModelRequest({ ...request, generation: { maxOutputTokens: 4000 } }).generation, { maxOutputTokens: 4000 });
  for (const maxOutputTokens of [0, -1, 1.5, Infinity]) assert.throws(() => parseModelRequest({ ...request, generation: { maxOutputTokens } }));
});

test('unrestricted gateway effort metadata exposes all native levels while mandatory thinking excludes None', () => {
  const reasoning = structuredClone(metadata);
  reasoning.reasoning = { supportedEfforts: null };
  reasoning.endpoints[0]!.parameters.push('reasoning', 'reasoning_effort');
  assert.deepEqual(modelReasoningEffortsFor(reasoning, route), [...modelReasoningEfforts]);
  reasoning.reasoning.mandatory = true;
  assert.deepEqual(modelReasoningEffortsFor(reasoning, route), modelReasoningEfforts.filter(effort => effort !== 'none'));
  assert.throws(() => routeGeneration(undefined, reasoning, { ...route, reasoningEffort: 'none' }), /do not advertise/);
  assert.deepEqual(modelReasoningEffortsFor(reasoning, { ...route, providers: ['fixture', 'missing'] }), []);
});

test('native OpenRouter keeps defaults absent and serializes owner reasoning without an output ceiling', async () => {
  for (const generation of [undefined, { reasoningEffort: 'max' as const }]) {
    const adapter = new OpenRouter(async (_url, options) => {
      const body = JSON.parse(String(options?.body));
      assert.equal(body.max_tokens, undefined); assert.deepEqual(body.reasoning, generation ? { effort: 'max' } : undefined);
      const frames = [
        { id: 'fixture', choices: [{ index: 0, delta: { reasoning: 'Private reasoning' }, finish_reason: null }] },
        { id: 'fixture', choices: [{ index: 0, delta: { content: 'Hello' }, finish_reason: 'stop' }] },
      ];
      return new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
    });
    const events = [];
    for await (const event of adapter.chat({ model: route.model, messages: [{ role: 'user', content: 'Hi' }], provider: {}, generation }, 'fixture', new AbortController().signal)) events.push(event);
    assert.deepEqual(events.find(event => event.kind === 'progress'), { kind: 'progress', phase: 'reasoning' });
    const result = events.at(-1); assert.equal(result?.kind === 'result' && result.continuation.reasoning, 'Private reasoning');
  }
});

test('progress reflects stream phases without persisting every token or exposing reasoning', () => {
  let time = 1000;
  const attempt: ModelAttempt = { id: randomUUID(), model: route.model, startedAt: new Date(time).toISOString(), status: 'running', text: '', usage: { inputTokens: null, outputTokens: null, cost: null, accounting: 'unknown' } };
  const progress = new AttemptProgress(attempt, () => time);
  assert.equal(progress.observe({ kind: 'progress', phase: 'reasoning' }), true);
  for (let index = 0; index < 100; index++) { time++; assert.equal(progress.observe({ kind: 'progress', phase: 'reasoning' }), false); }
  assert.deepEqual(Object.keys(attempt.progress!), ['phase', 'updatedAt']);
  time += 250; assert.equal(progress.observe({ kind: 'progress', phase: 'reasoning' }), true);
  assert.equal(progress.observe({ kind: 'progress', phase: 'tool-proposal' }), true);
  assert.equal(progress.observe({ kind: 'progress', phase: 'reasoning' }), false);
  assert.equal(attempt.progress?.phase, 'tool-proposal');
  assert.equal(progress.observe({ kind: 'usage', usage: attempt.usage }), true);
});

test('callback progress streams before completion and preserves failure and terminal value', async () => {
  let release: (() => void) | undefined;
  const stream = progressStream(async report => {
    report('reasoning'); report('reasoning');
    await new Promise<void>(resolve => { release = resolve; });
    report('tool-proposal'); return 42;
  });
  assert.deepEqual(await stream.next(), { value: { kind: 'progress', phase: 'reasoning' }, done: false });
  release!();
  assert.deepEqual(await stream.next(), { value: { kind: 'progress', phase: 'tool-proposal' }, done: false });
  assert.deepEqual(await stream.next(), { value: 42, done: true });
  const failed = progressStream(async report => { report('reasoning'); throw new Error('Disconnected'); });
  assert.equal((await failed.next()).value?.kind, 'progress');
  await assert.rejects(failed.next(), /Disconnected/);
});
