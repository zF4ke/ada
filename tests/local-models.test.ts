import { test } from 'node:test';
import { loadedLocalRuntime } from './fixtures/loaded-local-runtime.ts';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalModels, validateLocalConfiguration } from '../apps/server/src/models/local.ts';
import { defaultConfiguration, ModelService, validateConfiguration } from '../apps/server/src/models/service.ts';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import { ModelCredentials } from '../apps/server/src/models/credentials.ts';
import { OpenRouter } from '../apps/server/src/models/openrouter.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { supportsAccounting } from '../apps/server/src/models/accounting-store.ts';
import { localChoice, cliChoice, zenChoice, modelChoices, codexChoice } from '../packages/protocol/src/models.ts';
import type { ModelStreamEvent } from '../apps/server/src/models/stream.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';
import { modelTokenPrice } from '../apps/desktop/src/renderer/model-price.ts';
import { consolidationTool } from '../apps/server/src/knowledge/tools.ts';
import { localModelSettingsFor, saveLocalModelSettings } from '../packages/protocol/src/local-model-settings.ts';

const configuration = { baseUrl: 'http://127.0.0.1:1234/v1', model: 'test-qwen', contextLength: 8192, maxOutputTokens: 2048, images: false };
const tool = { type: 'function' as const, function: { name: 'read_note', description: 'Read the note', parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false } } };
const frame = (delta: unknown, finish: string | null = null) => ({ id: 'local-response', choices: [{ index: 0, delta, finish_reason: finish }] });
function stream(frames: unknown[], done = true) {
  return new Response(frames.map(frame => `data: ${JSON.stringify(frame)}\n\n`).join('') + (done ? 'data: [DONE]\n\n' : ''), { headers: { 'Content-Type': 'text/event-stream' } });
}
async function collect(local: LocalModels, messages: ChatMessage[] = [{ role: 'user', content: 'Read the note' }], signal = new AbortController().signal) {
  const events: ModelStreamEvent[] = [];
  for await (const event of local.chat(configuration, { messages, tools: [tool], toolChoice: 'required' }, signal)) events.push(event);
  return events;
}

test('local configuration pins the loopback server, model, limits and charging policy', () => {
  const config = { ...defaultConfiguration(), selected: localChoice.id, local: configuration, routes: [{ model: localChoice.id, providers: ['local'], charging: 'local' }] };
  assert.deepEqual(validateConfiguration(config).local, configuration);
  for (const baseUrl of ['https://example.com/v1', 'http://192.168.0.2:1234/v1', 'http://localhost:1234/v1', 'http://127.0.0.1:1234/v1?proxy=remote', 'http://key@127.0.0.1/v1', 'http://127.0.0.1/other']) assert.throws(() => validateLocalConfiguration({ ...configuration, baseUrl }));
  for (const changes of [{ model: '' }, { maxOutputTokens: 8192 }, { contextLength: 512 }, { maxOutputTokens: 2.5 }]) assert.throws(() => validateLocalConfiguration({ ...configuration, ...changes }));
  assert.throws(() => validateConfiguration({ ...config, local: undefined }));
  assert.throws(() => validateConfiguration({ ...config, routes: [{ ...config.routes[0], charging: 'free' }] }));
  assert.throws(() => validateConfiguration({ ...config, routes: [{ ...config.routes[0], providers: ['openrouter'] }] }));
});

test('local generation profile validates explicit choices without changing existing defaults', () => {
  assert.deepEqual(validateLocalConfiguration(configuration), configuration);
  for (const generationProfile of ['server', 'qwen35']) assert.equal(validateLocalConfiguration({ ...configuration, generationProfile }).generationProfile, generationProfile);
  for (const generationProfile of ['unknown', '', 1, null]) assert.throws(() => validateLocalConfiguration({ ...configuration, generationProfile }), { code: 'invalid_configuration' });
});

test('local settings keep independent endpoint and model limits instead of inheriting a prior model', () => {
  const qwen = { ...configuration, generationProfile: 'qwen35' as const };
  const gemma = { ...configuration, model: 'gemma-q3', contextLength: 16384, maxOutputTokens: 4096, images: true };
  const profiles = saveLocalModelSettings(saveLocalModelSettings([], qwen), gemma);
  assert.deepEqual(localModelSettingsFor(`${configuration.baseUrl}/`, qwen.model, profiles), { ...qwen, baseUrl: `${configuration.baseUrl}/` });
  assert.deepEqual(localModelSettingsFor(configuration.baseUrl, gemma.model, profiles), gemma);
  const unseen = localModelSettingsFor(configuration.baseUrl, 'gptoss-q3', profiles);
  assert.equal(unseen.generationProfile, 'server'); assert.equal(unseen.images, false); assert.equal(unseen.contextLength, 32768); assert.equal(unseen.maxOutputTokens, 2048);
  assert.equal(localModelSettingsFor('http://127.0.0.1:4321/v1', qwen.model, profiles).generationProfile, 'server');
  const config = { ...defaultConfiguration(), local: qwen, localModels: profiles };
  assert.deepEqual(validateConfiguration(config).localModels, profiles);
  assert.throws(() => validateConfiguration({ ...config, localModels: [qwen, { ...qwen, baseUrl: `${qwen.baseUrl}/` }] }), { code: 'invalid_configuration' });
  assert.throws(() => validateConfiguration({ ...config, localModels: [{ ...gemma, maxOutputTokens: gemma.contextLength }] }), { code: 'invalid_configuration' });
});

test('switching local models persists each budget and restart restores the active model limits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-local-limits-'));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let service = new ModelService(persistence, directory);
  try {
    await service.initialize(false);
    const route = { model: localChoice.id, providers: ['local'], charging: 'local' as const };
    await service.configure({ ...service.state().configuration, selected: localChoice.id, routes: [route], local: configuration });
    const second = { ...configuration, model: 'gemma-q3', contextLength: 16384, maxOutputTokens: 8192 };
    await service.configure({ ...service.state().configuration, local: second });
    assert.deepEqual(await service.contextLimits(localChoice.id), { contextLength: 16384, maxOutputTokens: 8192, outputReserveTokens: 8192 });
    assert.deepEqual(service.state().configuration.localModels?.map(profile => [profile.model, profile.contextLength, profile.maxOutputTokens]), [[configuration.model, 8192, 2048], ['gemma-q3', 16384, 8192]]);
    await service.close(); service = new ModelService(persistence, directory); await service.initialize(false);
    assert.deepEqual(await service.contextLimits(localChoice.id), { contextLength: 16384, maxOutputTokens: 8192, outputReserveTokens: 8192 });
    const restored = localModelSettingsFor(configuration.baseUrl, configuration.model, service.state().configuration.localModels ?? []);
    await service.configure({ ...service.state().configuration, local: restored });
    assert.deepEqual(await service.contextLimits(localChoice.id), { contextLength: 8192, maxOutputTokens: 2048, outputReserveTokens: 2048 });
  } finally { await service.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

test('local generation profile leaves server defaults untouched unless explicitly selected', async () => {
  for (const generationProfile of [undefined, 'server'] as const) {
    const local = loadedLocalRuntime(async (_url, options) => {
      const body = JSON.parse(String(options?.body));
      for (const field of ['temperature', 'top_p', 'top_k', 'presence_penalty', 'repeat_penalty']) assert.equal(body[field], undefined);
      assert.equal(body.generationProfile, undefined);
      return stream([frame({ content: 'Default' }), frame({}, 'stop')]);
    });
    for await (const _event of local.chat({ ...configuration, ...(generationProfile ? { generationProfile } : {}) }, { messages: [{ role: 'user', content: 'A test' }] }, new AbortController().signal)) { /* Inspect only the native request. */ }
  }
});

test('local generation profile sends exact Qwen3.5 native parameters with unchanged tools', async () => {
  const local = loadedLocalRuntime(async (_url, options) => {
    const body = JSON.parse(String(options?.body));
    for (const [field, expected] of Object.entries({ temperature: 1, top_p: .95, top_k: 20, presence_penalty: 1.5, repeat_penalty: 1 })) assert.equal(body[field], expected);
    assert.equal(body.generationProfile, undefined); assert.equal(body.model, configuration.model); assert.deepEqual(body.tools, [tool]); assert.equal(body.tool_choice, 'required');
    return stream([frame({ tool_calls: [{ index: 0, id: 'profile-tool', function: { name: 'read_note', arguments: '{"id":"note"}' } }] }), frame({}, 'tool_calls')]);
  });
  const events: ModelStreamEvent[] = [];
  for await (const event of local.chat({ ...configuration, generationProfile: 'qwen35' }, { messages: [{ role: 'user', content: 'A test' }], tools: [tool], toolChoice: 'required' }, new AbortController().signal)) events.push(event);
  assert.ok(events.some(event => event.kind === 'result' && event.tools[0]?.name === 'read_note'));
});

test('local native tools use the exact schema, split arguments and private thinking continuation', async () => {
  let requests = 0;
  const local = loadedLocalRuntime(async (url, options) => {
    assert.equal(String(url), `${configuration.baseUrl}/chat/completions`);
    const headers = new Headers(options?.headers); assert.equal(headers.has('authorization'), false); assert.equal(options?.redirect, 'error');
    const body = JSON.parse(String(options?.body));
    assert.equal(body.model, configuration.model); assert.equal(body.max_tokens, 2048); assert.equal(body.tool_choice, 'required'); assert.deepEqual(body.tools, [tool]);
    for (const field of ['provider', 'plugins', 'service_tier', 'toolChoice']) assert.equal(body[field], undefined);
    if (++requests === 1) return stream([frame({ reasoning_content: 'Private analysis' }), frame({ tool_calls: [{ index: 0, id: 'read-1', function: { name: 'read_note', arguments: '{"id":' } }] }), frame({ tool_calls: [{ index: 0, function: { arguments: '"note-1"}' } }] }), frame({}, 'tool_calls'), { choices: [], usage: { prompt_tokens: 25, completion_tokens: 7, cost: 999 } }]);
    assert.equal(body.messages[1].reasoning_content, 'Private analysis'); assert.equal(body.messages[1].reasoning, undefined); assert.equal(body.messages[1].local, undefined);
    assert.equal(body.messages[2].tool_call_id, 'read-1');
    return stream([frame({ content: 'Checked' }), frame({}, 'stop')]);
  });
  const events = await collect(local); const result = events.find(event => event.kind === 'result');
  assert.equal(result?.kind, 'result'); if (result?.kind !== 'result') return;
  assert.deepEqual(result.tools, [{ id: 'read-1', name: 'read_note', arguments: { id: 'note-1' } }]);
  assert.equal(result.continuation.reasoning, 'Private analysis'); assert.equal(events.some(event => event.kind === 'text'), false);
  assert.ok(events.filter(event => event.kind === 'usage').every(event => event.usage.cost === 0));
  await collect(local, [{ role: 'user', content: 'Read note-1' }, result.continuation as ChatMessage, { role: 'tool', tool_call_id: 'read-1', content: 'Checked' }]);
});

test('local malformed proposals, partial responses and cancellation never produce admitted tools', async () => {
  for (const args of ['{"id":2}', '{"id":', '{"id":"ok","extra":true}']) await assert.rejects(collect(loadedLocalRuntime(async () => stream([frame({ tool_calls: [{ index: 0, id: 'bad', function: { name: 'read_note', arguments: args } }] }), frame({}, 'tool_calls')]))));
  await assert.rejects(collect(loadedLocalRuntime(async () => stream([frame({ content: 'Partial' }), frame({}, 'stop')], false))), /before completion/);
  await assert.rejects(collect(loadedLocalRuntime(async () => stream([frame({ tool_calls: [{ index: 0, id: 'bad', function: { name: 'unknown', arguments: '{}' } }] }), frame({}, 'tool_calls')]))));
  const controller = new AbortController(); controller.abort();
  await assert.rejects(collect(loadedLocalRuntime(async () => stream([frame({}, 'stop')])), undefined, controller.signal));
  await assert.rejects(collect(loadedLocalRuntime(async () => { throw new Error('Must not dispatch'); }), [{ role: 'assistant', content: 'Old', local: { baseUrl: configuration.baseUrl, model: 'different-model' } }]), /context|connector/i);
});

test('the real consolidation union reaches local inference and still validates branch arguments', async () => {
  const args = { action: 'undo', recordId: randomUUID(), revisionId: randomUUID(), rationale: 'Qualification' };
  const local = loadedLocalRuntime(async (_url, options) => {
    const request = JSON.parse(String(options?.body));
    // LM Studio rejects a function whose root properties object is absent.
    assert.deepEqual(request.tools[0].function.parameters.properties, {});
    return stream([frame({ tool_calls: [{ index: 0, id: 'union', function: { name: 'consolidate_knowledge', arguments: JSON.stringify(args) } }] }), frame({}, 'tool_calls')]);
  });
  const invoke = async () => { for await (const event of local.chat(configuration, { messages: [{ role: 'user', content: 'Undo' }], tools: [consolidationTool] }, new AbortController().signal)) if (event.kind === 'result') return event; return undefined; };
  assert.deepEqual((await invoke())?.tools[0]?.arguments, args);
  args.action = 'merge'; await assert.rejects(invoke());
});

test('durable local service works without cloud credentials or accounting lookups and records exact runtime settings', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada local model ')); const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let cloudCalls = 0, localCalls = 0;
  const forbidden = async () => { cloudCalls++; throw new Error('Cloud must not be contacted'); };
  const service = new ModelService(persistence, directory, new ModelCatalog(forbidden), new OpenRouter(forbidden), new ModelCredentials(directory, ''), undefined, undefined,
    loadedLocalRuntime(async () => { localCalls++; return stream([frame({ content: 'Local reply' }), frame({}, 'stop')]); }));
  try {
    await service.initialize(false);
    await service.configure({ ...defaultConfiguration(), selected: localChoice.id, local: configuration, routes: [{ model: localChoice.id, providers: ['local'], charging: 'local' }] });
    const id = randomUUID(), input = { id, model: localChoice.id, messages: [{ role: 'user', content: 'Reply' }] };
    await service.invoke(input);
    let result;
    for (let index = 0; index < 100; index++) { result = await service.attempt(id); if (result?.status !== 'running') break; await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.equal(result?.status, 'complete'); assert.equal(result?.text, 'Local reply'); assert.equal(result?.usage.cost, 0); assert.equal(result?.accountingPending, false);
    assert.deepEqual(result?.route?.local, configuration); assert.equal(supportsAccounting(result!), false);
    await service.invoke(input); assert.equal(localCalls, 1); assert.equal(cloudCalls, 0); assert.equal(await service.contextWindow(localChoice.id), 8192);
    await service.configure({ ...service.state().configuration, local: { ...configuration, generationProfile: 'qwen35' } });
    assert.equal((await persistence.modelConfiguration())?.local?.generationProfile, 'qwen35');
    const profiled = await service.invoke({ ...input, id: randomUUID() });
    assert.equal(profiled.route?.local?.generationProfile, 'qwen35');
  } finally { await service.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

test('local continuations cannot be silently replayed through another model connector', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada local continuation '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let cloudCalls = 0;
  const forbidden = async () => { cloudCalls++; throw new Error('Must not dispatch foreign continuation'); };
  const service = new ModelService(persistence, directory, new ModelCatalog(forbidden), new OpenRouter(forbidden), new ModelCredentials(directory, ''));
  try {
    await service.initialize(false);
    for (const model of [codexChoice.id, cliChoice.id, zenChoice.id, modelChoices[0].id]) {
      await assert.rejects(service.invoke({ id: randomUUID(), model,
        messages: [{ role: 'assistant', content: 'Local response', local: { baseUrl: configuration.baseUrl, model: configuration.model } }] }),
      { code: 'continuation_mismatch' });
    }
    assert.equal(cloudCalls, 0);
  } finally { await service.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});

test('picker prices keep unknown values distinct from zero and show each token direction', () => {
  const endpoint = { provider: 'test', name: 'Test', contextLength: 8192, parameters: [], price: { input: 0, output: 0.000001, baseFree: false, other: {} } };
  assert.equal(modelTokenPrice([endpoint], 'input'), '$0'); assert.equal(modelTokenPrice([endpoint], 'output'), '$1'); assert.equal(modelTokenPrice([], 'input'), 'Not published');
  assert.equal(modelTokenPrice([{ ...endpoint, price: { ...endpoint.price, input: null } }], 'input'), 'Not published');
});
