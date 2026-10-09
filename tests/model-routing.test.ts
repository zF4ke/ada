import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import type { ModelConfiguration } from '../packages/protocol/src/models.ts';

const model = 'z-ai/glm-5.3-flash';
const endpoint = (tag: string, prompt = '0.0000001', completion = '0.0000005', tools = true, status = 0) =>
  ({ tag, name: tag, status, pricing: { prompt, completion }, supported_parameters: tools ? ['tools'] : [], context_length: 32768 });
const configuration = (providers: string[], charging: 'paid' | 'free' = 'paid'): ModelConfiguration => ({ version: 1, selected: model, embedding: null, routes: [{ model, providers, charging, providerSelection: 'manual' }] });
function catalog(endpoints: unknown[]) {
  return new ModelCatalog(async input => String(input).endsWith('/endpoints')
    ? Response.json({ data: { endpoints } })
    : Response.json({ data: [{ id: model, name: model, architecture: { input_modalities: ['text'] } }] }));
}

test('provider fallback stays within healthy, tool-capable, owner-enabled routes', async () => {
  const value = catalog([endpoint('first'), endpoint('second'), endpoint('unapproved')]);
  const policy = await value.admit(configuration(['first', 'second']), model, { tools: true, images: false });
  assert.ok('only' in policy);
  assert.deepEqual(policy.only, ['first', 'second']);
  assert.ok('order' in policy);
  assert.deepEqual(policy.order, ['first', 'second']);
  assert.equal(policy.allow_fallbacks, true);
});

test('unavailable or incompatible enabled providers do not block a healthy enabled backup', async () => {
  for (const bad of [endpoint('first', '0.1', '0.1', true, -1), endpoint('first', '0.1', '0.1', false), endpoint('first', 'unknown')]) {
    const policy = await catalog([bad, endpoint('second'), endpoint('unapproved')]).admit(configuration(['first', 'second']), model, { tools: true, images: false });
    assert.ok('only' in policy);
    assert.deepEqual(policy.only, ['second']);
    assert.ok('order' in policy);
    assert.deepEqual(policy.order, ['second']);
    assert.equal(policy.allow_fallbacks, false);
  }
});

test('free-route backups remain verified zero-price and never admit paid or unknown-price providers', async () => {
  const policy = await catalog([endpoint('paid'), endpoint('unknown', 'unknown'), endpoint('free', '0', '0')])
    .admit(configuration(['paid', 'unknown', 'free'], 'free'), model, { tools: true, images: false });
  assert.ok('only' in policy);
  assert.deepEqual(policy.only, ['free']);
  assert.equal(policy.allow_fallbacks, false);
  assert.deepEqual(policy.max_price, { prompt: '0', completion: '0', request: '0', image: '0', audio: '0' });
  await assert.rejects(() => catalog([endpoint('paid')]).admit(configuration(['paid'], 'free'), model, { tools: true, images: false }),
    error => error instanceof Error && 'code' in error && error.code === 'price_changed');
});

test('one enabled provider never expands routing to unapproved healthy alternatives', async () => {
  const policy = await catalog([endpoint('first'), endpoint('unapproved')]).admit(configuration(['first']), model, { tools: true, images: false });
  assert.ok('only' in policy);
  assert.deepEqual(policy.only, ['first']);
  assert.equal(policy.allow_fallbacks, false);
});

test('automatic selection lets OpenRouter choose and recover across providers without a stale pin', async () => {
  const config = configuration(['stale']);
  config.routes[0]!.providerSelection = 'automatic';
  const policy = await catalog([endpoint('healthy'), endpoint('backup')]).admit(config, model, { tools: true, images: false });
  assert.equal('only' in policy, false);
  assert.equal('order' in policy, false);
  assert.equal(policy.allow_fallbacks, true);
  assert.equal('sort' in policy, false, 'Automatic selection keeps OpenRouter price and uptime load balancing.');
  assert.equal(policy.require_parameters, true);
});

test('automatic free selection keeps zero-price caps and needs current free capability evidence', async () => {
  const config = configuration([], 'free');
  config.routes[0]!.providerSelection = 'automatic';
  const policy = await catalog([endpoint('paid'), endpoint('free', '0', '0')]).admit(config, model, { tools: true, images: false });
  assert.equal('only' in policy, false);
  assert.equal(policy.allow_fallbacks, true);
  assert.equal(policy.max_price?.prompt, '0');
  await assert.rejects(() => catalog([endpoint('paid')]).admit(config, model, { tools: true, images: false }),
    error => error instanceof Error && 'code' in error && error.code === 'price_changed');
});

test('embedding fallback also stays within configured providers and skips unavailable entries', async () => {
  const value = new ModelCatalog(async input => String(input).endsWith('/endpoints')
    ? Response.json({ data: { endpoints: [endpoint('first', '0.1', '0', false, -1), endpoint('second'), endpoint('third'), endpoint('unapproved')] } })
    : Response.json({ data: [{ id: 'openai/text-embedding-3-small' }] }));
  const policy = await value.admitEmbedding({ model: 'openai/text-embedding-3-small', dimensions: 1536, generation: 'fixture-index', providers: ['first', 'second', 'third'] });
  assert.ok('only' in policy);
  assert.deepEqual(policy.only, ['second', 'third']);
  assert.equal(policy.allow_fallbacks, true);
});
