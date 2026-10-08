import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LocalModels } from '../apps/server/src/models/local.ts';
import { automaticLoadingDisabled } from '../apps/server/src/models/local-loading-policy.ts';

const configuration = { baseUrl: 'http://127.0.0.1:1234/v1', model: 'test-qwen', contextLength: 8192, maxOutputTokens: 2048, images: false };
const inventory = (loaded = true) => ({ models: [{ type: 'llm', key: 'test-qwen', loaded_instances: loaded ? [{ id: 'test-qwen-instance', config: { context_length: 8192 } }] : [] }] });
const response = () => new Response('data: {"id":"guard-test","choices":[{"index":0,"delta":{"content":"Ready"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } });
async function chat(local: LocalModels, signal = new AbortController().signal) {
  for await (const _event of local.chat(configuration, { messages: [{ role: 'user', content: 'A synthetic test' }] }, signal)) { /* Exercise the real dispatch boundary. */ }
}

for (const [name, value] of [['unloaded', inventory(false)], ['missing', { models: [] }], ['malformed', { data: [{ id: configuration.model }] }]] as const) {
  test(`local inference never posts when fresh native inventory is ${name}`, async () => {
    let posts = 0;
    const local = new LocalModels(async (_url, options) => {
      if (options?.method === 'POST') { posts++; return response(); }
      return Response.json(value);
    }, async () => true);
    await assert.rejects(chat(local)); assert.equal(posts, 0);
  });
}

test('local inference refuses stale cached loaded inventory after manual unload', async () => {
  let loaded = true, posts = 0, reads = 0;
  const local = new LocalModels(async (_url, options) => {
    if (options?.method === 'POST') { posts++; return response(); }
    reads++; return Response.json(inventory(loaded));
  }, async () => true);
  await local.inspect(configuration.baseUrl); loaded = false;
  await assert.rejects(chat(local)); assert.equal(posts, 0); assert.equal(reads, 2);
});

test('local inference fails closed on unavailable inventory without compatibility fallback', async () => {
  const requests: string[] = [];
  const local = new LocalModels(async url => { requests.push(String(url)); return new Response(null, { status: 503 }); }, async () => true);
  await assert.rejects(chat(local)); assert.deepEqual(requests, ['http://127.0.0.1:1234/api/v1/models']);
});

test('local inference cancellation during inventory prevents posting', async () => {
  const controller = new AbortController(); let posts = 0;
  const local = new LocalModels(async (_url, options) => {
    if (options?.method === 'POST') { posts++; return response(); }
    controller.abort(new Error('Synthetic canceled request')); return Response.json(inventory());
  }, async () => true);
  await assert.rejects(chat(local, controller.signal)); assert.equal(posts, 0);
});

test('an already canceled local request performs no inventory or inference requests', async () => {
  let requests = 0; const controller = new AbortController(); controller.abort();
  const local = new LocalModels(async () => { requests++; return response(); }, async () => true);
  await assert.rejects(chat(local, controller.signal)); assert.equal(requests, 0);
});

test('loaded inference requires disabled automatic loading policy and uses the exact instance', async () => {
  const requests: string[] = []; let posts = 0, policyReads = 0;
  const local = new LocalModels(async (url, options) => {
    requests.push(String(url));
    if (options?.method === 'POST') { posts++; assert.equal(JSON.parse(String(options.body)).model, 'test-qwen-instance'); return response(); }
    return Response.json(inventory());
  }, async () => { policyReads++; return true; });
  await chat(local); await chat(local);
  assert.equal(posts, 2); assert.equal(policyReads, 2);
  assert.deepEqual(requests, ['http://127.0.0.1:1234/api/v1/models', `${configuration.baseUrl}/chat/completions`, 'http://127.0.0.1:1234/api/v1/models', `${configuration.baseUrl}/chat/completions`]);
});

for (const name of ['enabled', 'unknown', 'mismatched'] as const) test(`loaded inventory cannot authorize inference when loading policy is ${name}`, async () => {
  let posts = 0;
  const local = new LocalModels(async (_url, options) => { if (options?.method === 'POST') { posts++; return response(); } return Response.json(inventory()); }, async () => false);
  await assert.rejects(chat(local), /JIT|automatic loading/); assert.equal(posts, 0);
});

test('loading policy requires exact disabled JIT and the matching local server port', () => {
  assert.equal(automaticLoadingDisabled({ port: 1234, justInTimeModelLoading: false }, configuration.baseUrl), true);
  for (const value of [undefined, null, [], {}, { port: 1234 }, { port: 1234, justInTimeModelLoading: true }, { port: '1234', justInTimeModelLoading: false },
    { port: 4321, justInTimeModelLoading: false }, { port: 1234, justInTimeModelLoading: 'false' }]) assert.equal(automaticLoadingDisabled(value, configuration.baseUrl), false);
});

test('ambiguous loaded instances cannot cause an arbitrary model selection', async () => {
  let posts = 0;
  const local = new LocalModels(async (_url, options) => {
    if (options?.method === 'POST') { posts++; return response(); }
    const value = inventory(); value.models[0]!.loaded_instances.push({ id: 'second-instance', config: { context_length: 8192 } });
    return Response.json(value);
  }, async () => true);
  await assert.rejects(chat(local)); assert.equal(posts, 0);
});

test('cancellation during loading policy verification prevents posting', async () => {
  let posts = 0; const controller = new AbortController();
  const local = new LocalModels(async (_url, options) => { if (options?.method === 'POST') { posts++; return response(); } return Response.json(inventory()); },
    async () => { controller.abort(new Error('Synthetic canceled policy check')); return true; });
  await assert.rejects(chat(local, controller.signal)); assert.equal(posts, 0);
});
