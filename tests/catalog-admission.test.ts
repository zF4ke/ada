import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import { defaultConfiguration } from '../apps/server/src/models/configuration.ts';
import { modelChoices, type ModelConfiguration } from '../packages/protocol/src/models.ts';

const selected = 'z-ai/glm-5.3-flash';
const configuration: ModelConfiguration = { ...defaultConfiguration(), selected, routes: [{ model: selected, providers: ['fixture'], charging: 'paid' }] };
const rows = modelChoices.map(choice => ({ id: choice.id, architecture: { input_modalities: ['text'] }, pricing: { prompt: '0', completion: '0' },
  supported_parameters: ['tools'] }));
const detail = { endpoints: [{ tag: 'fixture', context_length: 1048576, pricing: { prompt: '.000001', completion: '.000002' }, supported_parameters: ['tools'] }] };

test('inference verifies the selected route without fetching unrelated endpoints or embeddings', async () => {
  const paths: string[] = [];
  const catalog = new ModelCatalog(async url => {
    const path = new URL(String(url)).pathname.replace('/api/v1', ''); paths.push(path);
    if (path === '/models') return Response.json({ data: rows });
    if (path === `/models/${selected}/endpoints`) return Response.json({ data: detail });
    throw new Error('An unrelated provider must not delay this route.');
  });
  const admitted = await catalog.admit(configuration, selected, { tools: true, images: false });
  assert.deepEqual('only' in admitted ? admitted.only : undefined, ['fixture']);
  assert.deepEqual(paths, ['/models', `/models/${selected}/endpoints`]);
  assert.equal(catalog.readEmbedding(), null);
  assert.equal(catalog.read().find(entry => entry.id === selected)?.error, undefined);
});

test('concurrent admission shares selected metadata but a subsequent call rechecks availability', async () => {
  let release!: () => void, requests = 0, available = true;
  const started = new Promise<void>(resolve => { release = resolve; });
  const catalog = new ModelCatalog(async url => {
    requests++;
    if (String(url).endsWith('/models')) { await started; return Response.json({ data: available ? rows : [] }); }
    return Response.json({ data: detail });
  });
  const admit = () => catalog.admit(configuration, selected, { tools: true, images: false });
  const first = admit(), second = admit(); release();
  assert.deepEqual(await first, await second);
  assert.equal(requests, 2);
  available = false;
  await assert.rejects(admit(), error => error instanceof Error && /currently unavailable/.test(error.message));
  assert.equal(requests, 3, 'The next inference uses new availability evidence.');
});

test('free router admission rechecks zero prices without fetching paid routes', async () => {
  let prompt = '0';
  const paths: string[] = [];
  const catalog = new ModelCatalog(async url => {
    paths.push(String(url));
    if (!String(url).endsWith('/models')) throw new Error('Free routing needs no unrelated endpoint.');
    return Response.json({ data: rows.map(row => row.id === 'openrouter/free' ? { ...row, pricing: { prompt, completion: '0' } } : row) });
  });
  const free = defaultConfiguration();
  await catalog.admit(free, free.selected, { tools: true, images: false });
  prompt = '.00001';
  await assert.rejects(catalog.admit(free, free.selected, { tools: true, images: false }), /no longer verified free/);
  assert.equal(paths.length, 2);
});
