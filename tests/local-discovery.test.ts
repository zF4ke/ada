import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalModels } from '../apps/server/src/models/local.ts';
import { LocalDiscovery, parseLmStudioModels } from '../apps/server/src/models/local-discovery.ts';
import { ModelService } from '../apps/server/src/models/service.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { localChoice } from '../packages/protocol/src/models.ts';

const endpoint = 'http://127.0.0.1:1234/v1';
const loaded = (id = 'alias', context = 8192) => ({ id, config: { context_length: context } });
const model = (instances = [loaded()]) => ({ type: 'llm', key: 'publisher/model', display_name: 'Model', loaded_instances: instances,
  max_context_length: 262144, capabilities: { vision: true, trained_for_tool_use: true }, quantization: { name: 'Q4_K_M' } });
const metadata = (instances = [loaded()]) => ({ models: [model(instances), { type: 'embedding', key: 'embedding' }] });

test('native metadata preserves exact instance aliases and separates loaded context from weight capacity', async () => {
  const local = new LocalModels(async (url, options) => {
    assert.equal(String(url), 'http://127.0.0.1:1234/api/v1/models'); assert.equal(options?.redirect, 'error');
    return Response.json(metadata());
  });
  const result = await local.inspect(`${endpoint}/`);
  assert.equal(result.baseUrl, endpoint); assert.deepEqual(result.models, ['publisher/model', 'alias']);
  assert.deepEqual(result.details?.find(info => info.id === 'alias'), { id: 'alias', name: 'Model', loaded: true, contextLength: 8192,
    maximumContextLength: 262144, images: true, tools: true, quantization: 'Q4_K_M' });
  assert.equal(await local.contextLength(endpoint, 'alias'), 8192);
  assert.equal(await local.contextLength(endpoint, 'publisher/model'), 8192);
  const unloaded = parseLmStudioModels(metadata([])).details![0]!;
  assert.equal(unloaded.loaded, false); assert.equal(unloaded.contextLength, undefined); assert.equal(unloaded.maximumContextLength, 262144);
  assert.deepEqual(await local.discover(endpoint), result.models);
});

test('ambiguous canonical instances have no inferred loaded window and duplicate instance identities are rejected', () => {
  const discovery = parseLmStudioModels(metadata([loaded('one', 8192), loaded('two', 16384)]));
  assert.equal(discovery.details?.find(info => info.id === 'publisher/model')?.contextLength, undefined);
  assert.equal(discovery.details?.find(info => info.id === 'one')?.contextLength, 8192);
  assert.equal(discovery.details?.find(info => info.id === 'two')?.contextLength, 16384);
  assert.throws(() => parseLmStudioModels(metadata([loaded('publisher/model'), loaded('publisher/model', 16384)])), { code: 'local_unavailable' });
  const invalidContext = parseLmStudioModels(metadata([loaded('alias', -1)])).details!.find(info => info.id === 'alias')!;
  assert.equal(invalidContext.contextLength, undefined); assert.equal(invalidContext.maximumContextLength, 262144);
});

test('unsupported, unavailable and malformed native metadata falls back without inventing loaded capabilities', async () => {
  for (const native of [() => new Response('', { status: 404 }), () => { throw new Error('Unavailable'); },
    () => Response.json({ models: [{ type: 'llm', key: 'bad', loaded_instances: 'bad' }] }), () => new Response('not json')]) {
    const urls: string[] = [];
    const local = new LocalModels(async url => {
      urls.push(String(url));
      return String(url).includes('/api/v1/models') ? native() : Response.json({ data: [{ id: 'fallback' }, { id: 'fallback' }, { id: 'embed', type: 'embedding' }] });
    });
    assert.deepEqual(await local.inspect(endpoint), { baseUrl: endpoint, models: ['fallback'] });
    assert.deepEqual(urls, ['http://127.0.0.1:1234/api/v1/models', `${endpoint}/models`]);
    assert.equal(await local.contextLength(endpoint, 'fallback'), undefined);
  }
  let calls = 0;
  const local = new LocalModels(async () => { calls++; return Response.json(metadata()); });
  await assert.rejects(local.inspect('http://example.com/v1'), { code: 'invalid_configuration' });
  assert.equal(calls, 0);
});

test('cached context belongs to the exact endpoint and model and ignores older concurrent metadata refreshes', async () => {
  let calls = 0;
  const local = new LocalModels(async url => { calls++; return Response.json(metadata([loaded('alias', String(url).includes(':4321') ? 16384 : 8192)])); });
  assert.equal(await local.contextLength(endpoint, 'alias'), 8192);
  assert.equal(await local.contextLength(`${endpoint}/`, 'missing'), undefined);
  assert.equal(await local.contextLength('http://127.0.0.1:4321/v1', 'alias'), 16384);
  assert.equal(calls, 2);
  let release!: (response: Response) => void;
  let fetches = 0;
  const discovery = new LocalDiscovery(async () => ++fetches === 1 ? new Promise(resolve => { release = resolve; }) : Response.json(metadata([loaded('alias', 16384)])));
  const older = discovery.inspect(endpoint);
  await discovery.inspect(endpoint);
  release(Response.json(metadata([loaded('alias', 8192)]))); await older;
  assert.equal(await discovery.contextLength(endpoint, 'alias'), 16384); assert.equal(fetches, 2);
});

test('local context rejection invalidates cached loaded metadata before the next context lookup', async () => {
  let observations = 0;
  const local = new LocalModels(async url => String(url).endsWith('/chat/completions')
    ? Response.json({ error: { type: 'exceed_context_size_error' } }, { status: 400 })
    : Response.json(metadata([loaded('alias', ++observations === 1 ? 32768 : 8192)])), async () => true);
  assert.equal(await local.contextLength(endpoint, 'alias'), 32768);
  await assert.rejects(async () => {
    for await (const _event of local.chat({ baseUrl: endpoint, model: 'alias', contextLength: 32768, maxOutputTokens: 2048, images: false },
      { messages: [{ role: 'user', content: 'A test' }] }, new AbortController().signal)) { /* Rejection yields no result. */ }
  }, { code: 'input_limit' });
  assert.equal(await local.contextLength(endpoint, 'alias'), 8192); assert.equal(observations, 3);
});

test('service resolves actual loaded context and owner output settings for the current model after awaited discovery', async () => {
  for (const changedEndpoint of [false, true]) {
    const directory = await mkdtemp(join(tmpdir(), 'Ada metadata limits '));
    const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
    let release!: (response: Response) => void, started!: () => void;
    const pending = new Promise<void>(resolve => { started = resolve; });
    let calls = 0;
    const local = new LocalModels(async () => {
      if (++calls === 1) { started(); return new Promise(resolve => { release = resolve; }); }
      return Response.json(metadata([loaded('new-alias', 4096)]));
    });
    const service = new ModelService(persistence, directory, undefined, undefined, undefined, undefined, undefined, local);
    try {
      await service.initialize(false);
      await service.configure({ ...service.state().configuration, selected: localChoice.id, routes: [{ model: localChoice.id, providers: ['local'], charging: 'local' }],
        local: { baseUrl: endpoint, model: 'alias', contextLength: 32768, maxOutputTokens: 2048, images: false } });
      const limits = service.contextLimits(localChoice.id); await pending;
      await service.configure({ ...service.state().configuration, local: { baseUrl: changedEndpoint ? 'http://127.0.0.1:4321/v1' : endpoint,
        model: 'new-alias', contextLength: 16384, maxOutputTokens: 8192, images: false } });
      release(Response.json(metadata([loaded('alias', 32768), loaded('new-alias', 4096)])));
      assert.deepEqual(await limits, { contextLength: 4096, maxOutputTokens: 8192, outputReserveTokens: 8192 });
      assert.equal(await service.contextWindow(localChoice.id), 4096);
      assert.equal(calls, changedEndpoint ? 2 : 1);
      assert.equal((await service.discoverLocal({ baseUrl: endpoint })).baseUrl, endpoint);
    } finally { await service.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
  }
});

test('offline metadata uses saved limits without substituting advertised maximum capacity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada offline metadata '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  let offline = false;
  const local = new LocalModels(async () => { if (offline) throw new Error('Offline'); return Response.json(metadata([])); });
  const service = new ModelService(persistence, directory, undefined, undefined, undefined, undefined, undefined, local);
  try {
    await service.initialize(false);
    await service.configure({ ...service.state().configuration, selected: localChoice.id, routes: [{ model: localChoice.id, providers: ['local'], charging: 'local' }],
      local: { baseUrl: endpoint, model: 'publisher/model', contextLength: 16384, maxOutputTokens: 2048, images: false } });
    assert.deepEqual(await service.contextLimits(localChoice.id), { contextLength: 16384, maxOutputTokens: 2048, outputReserveTokens: 2048 });
    await service.configure({ ...service.state().configuration, local: { ...service.state().configuration.local!, model: randomUUID() } });
    assert.equal(await service.contextWindow(localChoice.id), 16384);
    offline = true;
    await service.configure({ ...service.state().configuration, local: { ...service.state().configuration.local!, baseUrl: 'http://127.0.0.1:4321/v1' } });
    assert.deepEqual(await service.contextLimits(localChoice.id), { contextLength: 16384, maxOutputTokens: 2048, outputReserveTokens: 2048 });
  } finally { await service.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
});
