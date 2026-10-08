import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import { defaultConfiguration, validateConfiguration } from '../apps/server/src/models/configuration.ts';
import { defaultFreeRoute, modelChoices } from '../packages/protocol/src/models.ts';
import { ModelError } from '../apps/server/src/models/json.ts';

const configuration = defaultConfiguration();
const entry = { id: 'openrouter/free', architecture: { input_modalities: ['text', 'image'] }, pricing: { prompt: '0', completion: '0' },
  context_length: 200000, top_provider: { context_length: null, max_completion_tokens: null }, supported_parameters: ['tools', 'tool_choice'] };

test('free router is an explicit virtual route and never fabricates a provider endpoint or fixed intelligence', async () => {
  const paths: string[] = [];
  const catalog = new ModelCatalog(async url => {
    paths.push(String(url));
    return Response.json({ data: String(url).endsWith('/models') ? [entry] : { endpoints: [] } });
  });
  assert.deepEqual(validateConfiguration(configuration).routes, [defaultFreeRoute()]);
  const policy = await catalog.admit(configuration, entry.id, { tools: true, images: true });
  assert.deepEqual(policy, { allow_fallbacks: false, require_parameters: true, max_price: { prompt: '0', completion: '0', request: '0', image: '0', audio: '0' } });
  assert.equal('only' in policy, false); assert.equal('order' in policy, false);
  const metadata = catalog.read().find(model => model.id === entry.id)!;
  assert.deepEqual(metadata.endpoints, []); assert.equal(metadata.intelligence, null); assert.equal(metadata.error, undefined);
  assert.equal(metadata.router?.kind, 'free-models'); assert.deepEqual(metadata.router?.parameters, ['tools', 'tool_choice']);
  assert.equal(paths.some(path => path.includes('/openrouter/free/endpoints')), false);
});

test('free routing cannot be disguised as a paid, provider-pinned, unknown or different model route', () => {
  for (const route of [{ ...defaultFreeRoute(), charging: 'paid' }, { ...defaultFreeRoute(), providers: ['invented-router-provider'] },
    { ...defaultFreeRoute(), routing: undefined }, { ...defaultFreeRoute(), routing: 'unknown' },
    { model: modelChoices[1].id, providers: [], charging: 'paid', routing: 'free-models' }]) {
    assert.throws(() => validateConfiguration({ ...configuration, routes: [route], selected: route.model }));
  }
});

test('router admission refreshes pricing and refuses missing, changed or unclassified prices and unsupported required tools', async () => {
  let raw: object = entry;
  const catalog = new ModelCatalog(async url => Response.json({ data: String(url).endsWith('/models') ? [raw] : { endpoints: [] } }));
  await catalog.admit(configuration, entry.id, { tools: true, images: false });
  for (const price of [{ prompt: '0.001', completion: '0' }, { prompt: '0', completion: '0', request: '0.01' },
    { prompt: '0', completion: '0', request: 'unknown' }, { prompt: '0' }]) {
    raw = { ...entry, pricing: price };
    await assert.rejects(catalog.admit(configuration, entry.id, { tools: true, images: false }), error => error instanceof ModelError && error.code === 'price_changed');
  }
  raw = { ...entry, pricing: undefined };
  await assert.rejects(catalog.admit(configuration, entry.id, { tools: true, images: false }), error => error instanceof ModelError && error.code === 'metadata_unavailable');
  raw = { ...entry, supported_parameters: ['tools'] };
  await catalog.admit(configuration, entry.id, { tools: true, images: false });
  raw = { ...entry, supported_parameters: ['tool_choice'] };
  await assert.rejects(catalog.admit(configuration, entry.id, { tools: true, images: false }), error => error instanceof ModelError && error.code === 'capability_unavailable');
});

test('failed router metadata refresh never authorizes from previously verified free prices', async () => {
  let offline = false;
  const catalog = new ModelCatalog(async url => offline ? new Response('', { status: 503 }) : Response.json({ data: String(url).endsWith('/models') ? [entry] : { endpoints: [] } }));
  await catalog.admit(configuration, entry.id, { tools: true, images: false }); offline = true;
  await assert.rejects(catalog.admit(configuration, entry.id, { tools: true, images: false }), error => error instanceof ModelError && error.code === 'metadata_unavailable');
  assert.equal(catalog.read().find(model => model.id === entry.id)?.errorCode, undefined);
});
