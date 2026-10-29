import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findIntelligence, intelligenceKey } from '../packages/protocol/src/intelligence.ts';
import { IntelligenceIndex, parseIntelligence } from '../apps/server/src/models/intelligence-index.ts';
import { CatalogMemory } from '../apps/server/src/models/catalog-memory.ts';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import { configuredModelChoices, freeOpenRouterChoices, cliChoice, type ModelMetadata } from '../packages/protocol/src/models.ts';

async function folder<T>(work: (path: string) => Promise<T>) {
  const path = await mkdtemp(join(tmpdir(), 'Ada model insights '));
  try { return await work(path); } finally { await rm(path, { recursive: true, force: true }); }
}
const entries = [{ slug: 'glm-5-3-flash', name: 'GLM 5.3 Flash', creator: 'zai', value: 33.7 }, { slug: 'gpt-6-luna', name: 'GPT-6 Luna', creator: 'openai', value: 61.2 },
  { slug: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', creator: 'deepseek', value: 40 }, { slug: 'deepseek-v4-flash-reasoning', name: 'DeepSeek V4 Flash', creator: 'deepseek', value: 44 }];

test('scores match by model identity, then name, and ambiguous names stay unscored', () => {
  assert.equal(intelligenceKey('z-ai/glm-5.3-flash:free'), 'glm-5-3-flash');
  assert.equal(findIntelligence(entries, 'z-ai/glm-5.3-flash')?.value, 33.7);
  assert.equal(findIntelligence(entries, 'codex/gpt-6-luna')?.value, 61.2);
  assert.equal(findIntelligence(entries, 'example/unknown', 'GPT-6 Luna')?.value, 61.2, 'Display name is the fallback');
  assert.equal(findIntelligence(entries, 'example/other', 'DeepSeek V4 Flash'), undefined, 'Two models share that name');
  assert.equal(findIntelligence(entries, 'deepseek/deepseek-v4-flash')?.value, 40, 'An exact identity still resolves');
});

test('the Artificial Analysis list is parsed defensively', () => {
  assert.deepEqual(parseIntelligence({ data: [{ slug: 'a', name: 'A', model_creator: { slug: 'x' }, evaluations: { artificial_analysis_intelligence_index: 50.5 } },
    { slug: 'b', name: 'B', evaluations: { artificial_analysis_intelligence_index: null } }, null] }), [{ slug: 'a', name: 'A', creator: 'x', value: 50.5 }]);
  assert.throws(() => parseIntelligence({ models: [] }));
});

test('scores are fetched at most once a day, survive restarts and failed refreshes', () => folder(async path => {
  let calls = 0, fail = false, now = Date.parse('2026-10-29T08:00:00Z');
  const transport = (async (_url: string, init: RequestInit) => {
    calls++; assert.equal((init.headers as Record<string, string>)['x-api-key'], 'fixture-key-123');
    if (fail) return new Response('{}', { status: 503 });
    return Response.json({ data: [{ slug: 'glm-5-3-flash', name: 'GLM 5.3 Flash', evaluations: { artificial_analysis_intelligence_index: 33.7 } }] });
  }) as typeof fetch;
  const credentials = { load: async () => {}, configured: () => true, get: () => 'fixture-key-123', set: async () => {} };
  const make = () => new IntelligenceIndex(path, transport, credentials as never, () => now);
  const index = make(); await index.load();
  await index.refresh(); await index.refresh();
  assert.equal(calls, 1, 'A second refresh the same day uses the cache');
  assert.equal(index.score('z-ai/glm-5.3-flash')?.value, 33.7);
  now += 25 * 60 * 60_000; fail = true; await index.refresh();
  assert.equal(calls, 2); assert.equal(index.score('z-ai/glm-5.3-flash')?.value, 33.7, 'A failed refresh keeps the last scores');
  assert.match(index.state().error ?? '', /keeps the last scores/);
  const restarted = make(); await restarted.load();
  assert.equal(restarted.score('z-ai/glm-5.3-flash')?.value, 33.7, 'Scores survive a restart');
}));

const endpoint = (input: number | null, output: number | null) => ({ provider: 'fixture', name: 'Fixture', price: { input, output, baseFree: false, other: {} }, parameters: ['tools'], contextLength: 1000 });
const metadata = (overrides: Partial<ModelMetadata> = {}): ModelMetadata => ({ id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', observedAt: '2026-10-29T08:00:00Z', modalities: ['text'], endpoints: [endpoint(1, 2)], intelligence: null, ...overrides });

test('remembered prices fill gaps and unloaded models without becoming verified', () => folder(async path => {
  const memory = new CatalogMemory(path); await memory.load();
  memory.remember([metadata()]); await memory.flush();
  const restarted = new CatalogMemory(path); await restarted.load();
  assert.deepEqual(restarted.present(metadata({ endpoints: [endpoint(null, null)] })).endpoints[0]!.price, { input: 1, output: 2, baseFree: false, other: {} }, 'An unpublished price shows the last one');
  assert.equal(restarted.present(metadata({ endpoints: [endpoint(3, 4)] })).endpoints[0]!.price.input, 3, 'A newer published price wins');
  restarted.remember([metadata({ endpoints: [endpoint(null, null)] })]);
  assert.equal(restarted.present(metadata({ endpoints: [] , observedAt: '' })).endpoints[0]!.price.input, 1, 'Gaps never erase the remembered price');
  const [unloaded] = restarted.unloaded(['z-ai/glm-5.3-flash', 'example/never-seen'], []);
  assert.equal(unloaded?.endpoints[0]?.price.input, 1); assert.equal(unloaded?.error, 'Metadata unavailable', 'Remembered entries cannot authorize a route');
  assert.equal(restarted.unloaded(['z-ai/glm-5.3-flash'], [metadata()]).length, 0);
}));

test('the catalog skips the network within its lifetime unless forced or a model is added', async () => {
  let calls = 0;
  const transport = (async (url: string) => { calls++; return Response.json({ data: url.endsWith('/endpoints') ? { endpoints: [] } : [] }); }) as typeof fetch;
  const catalog = new ModelCatalog(transport);
  await catalog.refresh([], false); const first = calls;
  await catalog.refresh([], false); assert.equal(calls, first, 'Within the lifetime nothing is fetched');
  await catalog.refresh(['example/new-model'], false); assert.ok(calls > first, 'A newly enabled model loads');
  const second = calls; await catalog.refresh(['example/new-model'], true); assert.ok(calls > second, 'Refresh always reloads');
});

test('the picker offers every free OpenRouter model that accepts tools, after subscriptions', () => {
  const price = { input: 0, output: 0, baseFree: true, other: {} };
  const openRouterModels = [{ id: 'google/gemma-4-31b-it:free', name: 'Google: Gemma 4 31B (free)', free: true, modalities: ['text'], price, tools: true },
    { id: 'example/no-tools:free', name: 'No tools (free)', free: true, modalities: ['text'], price, tools: false },
    { id: 'openrouter/free', name: 'Free router', free: true, modalities: ['text'], price, tools: true }];
  const choices = configuredModelChoices({ configuration: { version: 1, selected: 'openrouter/free', routes: [], embedding: null }, catalog: [], openRouterModels } as never).map(choice => choice.id);
  assert.ok(choices.includes('google/gemma-4-31b-it:free')); assert.ok(!choices.includes('example/no-tools:free'));
  assert.ok(choices.indexOf('google/gemma-4-31b-it:free') > choices.indexOf('codex/gpt-6-luna'), 'Free models follow subscriptions');
  assert.ok(!choices.includes(cliChoice.id), 'The retired CLI route is not offered');
  assert.deepEqual(freeOpenRouterChoices(openRouterModels).map(choice => choice.name), ['Google: Gemma 4 31B']);
});
