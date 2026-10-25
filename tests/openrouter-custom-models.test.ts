import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import { validateConfiguration } from '../apps/server/src/models/configuration.ts';
import { configuredModelChoices, type ModelConfiguration } from '../packages/protocol/src/models.ts';

const id = 'example/new-model:free';
const configuration: ModelConfiguration = { version: 1, selected: id, routes: [{ model: id, charging: 'free', providers: [], providerSelection: 'automatic', reasoningEffort: 'high' }], embedding: null };
const model = { id, name: 'New model', architecture: { input_modalities: ['text', 'image'] }, pricing: { prompt: '0', completion: '0' } };

test('a custom OpenRouter route survives configuration and appears once in the picker', () => {
  const saved = validateConfiguration(configuration);
  assert.deepEqual(saved, configuration);
  assert.equal(configuredModelChoices({ configuration: saved, catalog: [] }).filter(choice => choice.id === id).length, 1);
  for (const model of ['../example', 'example/../../keys', 'codex/unknown', 'local/unknown', 'opencode/unknown', 'https://example/model', 'example/model?key=value']) {
    assert.throws(() => validateConfiguration({ ...configuration, selected: model, routes: [{ ...configuration.routes[0], model }] }));
  }
});

test('a custom model uses its exact endpoint and free routes stop when the provider starts charging', async () => {
  let price = '0';
  const requested: string[] = [];
  const catalog = new ModelCatalog(async url => {
    const path = new URL(String(url)).pathname; requested.push(path);
    if (path.endsWith('/models')) return Response.json({ data: [model] });
    assert.equal(path, '/api/v1/models/example/new-model%3Afree/endpoints');
    return Response.json({ data: { endpoints: [{ tag: 'example', context_length: 32000, pricing: { prompt: price, completion: price }, supported_parameters: ['tools'] }] } });
  });
  await catalog.admit(configuration, id, { tools: true, images: true });
  assert.equal(requested.length, 2);
  price = '.000001';
  await assert.rejects(catalog.admit(configuration, id, { tools: true, images: false }), /no longer verified free/);
});

test('catalog discovery does not fetch every model endpoint and configured custom models stay visible', async () => {
  const endpoints: string[] = [];
  const catalog = new ModelCatalog(async url => {
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/models')) return Response.json({ data: [model, { ...model, id: 'another/model', name: 'Another' }] });
    if (path.endsWith('/embeddings/models')) return Response.json({ data: [] });
    endpoints.push(path);
    return Response.json({ data: { endpoints: [{ tag: 'example', pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] } });
  });
  await catalog.refresh([id]);
  assert.equal(catalog.inventory().length, 2);
  assert.equal(catalog.read().find(entry => entry.id === id)?.name, 'New model');
  assert.ok(!endpoints.some(path => path.includes('another/model')));
});
