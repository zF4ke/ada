import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import { modelChoices, type ModelConfiguration } from '../packages/protocol/src/models.ts';
import { ModelError } from '../apps/server/src/models/json.ts';

const selected = modelChoices[1].id;
const configuration: ModelConfiguration = { version: 1, selected, routes: [{ model: selected, providers: ['fixture'], charging: 'free' }], embedding: null };
const available = { id: selected, name: 'Synthetic model', architecture: { input_modalities: ['text'] } };
const endpoints = [{ tag: configuration.routes[0]!.providers[0], pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }];
const capabilities = { tools: true, images: false };

test('confirmed absent models clear earlier provider evidence and report unavailable without inference', async () => {
  let present = true;
  const catalog = new ModelCatalog(async url => {
    assert.ok(!String(url).includes('/chat/completions'));
    return String(url).endsWith('/models') ? Response.json({ data: present ? [available] : [] }) : Response.json({ data: { endpoints } });
  });
  await catalog.admit(configuration, selected, capabilities);
  present = false;
  await assert.rejects(catalog.admit(configuration, selected, capabilities), error =>
    error instanceof ModelError && error.code === 'model_unavailable' && /Select another model in Settings/.test(error.message));
  const metadata = catalog.read().find(entry => entry.id === selected)!;
  assert.equal(metadata.errorCode, 'model_unavailable'); assert.deepEqual(metadata.endpoints, []);
  assert.deepEqual(metadata.modalities, []); assert.equal(metadata.intelligence, null);
  assert.ok(Date.parse(metadata.observedAt) > 0);
});

test('confirmed empty provider inventories report route unavailability without inference', async () => {
  const catalog = new ModelCatalog(async url => {
    assert.ok(!String(url).includes('/chat/completions'));
    return String(url).endsWith('/models') ? Response.json({ data: [available] }) : Response.json({ data: { endpoints: [] } });
  });
  await assert.rejects(catalog.admit(configuration, selected, capabilities), error =>
    error instanceof ModelError && error.code === 'route_unavailable' && /No provider is currently serving/.test(error.message));
  const metadata = catalog.read().find(entry => entry.id === selected)!;
  assert.equal(metadata.errorCode, 'route_unavailable'); assert.deepEqual(metadata.endpoints, []);
});

test('failed catalog or endpoint refresh clears confirmed availability errors and cannot authorize from stale metadata', async () => {
  let mode: 'absent' | 'catalog-offline' | 'empty' | 'endpoint-offline' | 'available' | 'malformed' = 'absent';
  const catalog = new ModelCatalog(async url => {
    assert.ok(!String(url).includes('/chat/completions'));
    if (String(url).endsWith('/models')) return mode === 'catalog-offline' ? new Response('', { status: 503 }) : Response.json({ data: mode === 'absent' ? [] : [available] });
    if (mode === 'endpoint-offline') throw new Error('Synthetic endpoint transport failure');
    return Response.json({ data: mode === 'malformed' ? {} : { endpoints: mode === 'empty' ? [] : endpoints } });
  });
  for (const [confirmed, failure] of [['absent', 'catalog-offline'], ['empty', 'endpoint-offline'], ['available', 'malformed']] as const) {
    mode = confirmed; await catalog.refresh();
    mode = failure;
    await assert.rejects(catalog.admit(configuration, selected, capabilities), error => error instanceof ModelError && error.code === 'metadata_unavailable');
    const metadata = catalog.read().find(entry => entry.id === selected)!;
    assert.equal(metadata.errorCode, undefined); assert.equal(metadata.error, 'Metadata unavailable');
  }
});
