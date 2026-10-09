import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectModelRoute } from '../apps/desktop/src/renderer/model-selection.ts';
import { modelChoices, type ModelState } from '../packages/protocol/src/models.ts';
import { routerTokenPrice } from '../apps/desktop/src/renderer/model-price.ts';
import { validateConfiguration } from '../apps/server/src/models/configuration.ts';

const codex = 'codex/gpt-6-astra';
const state = (): ModelState => ({ configured: true, liveVerified: [], embeddingMetadata: null, catalog: [],
  configuration: { version: 1, selected: modelChoices[0].id, routes: [], embedding: null } });

test('selecting a Codex route refreshes missing metadata before configuring it', async () => {
  const initial = state(), refreshed = state();
  refreshed.catalog.push({ id: codex, name: 'GPT-6-Astra', observedAt: '', modalities: ['text'], intelligence: null,
    endpoints: [{ provider: 'codex', name: 'Codex subscription', price: { input: null, output: null, baseFree: false, other: {} }, parameters: ['tools'], contextLength: 0 }] });
  let refreshes = 0, configurations = 0;
  const result = await selectModelRoute(initial, codex, async () => { refreshes++; return refreshed; }, async configuration => {
    configurations++; return { ...refreshed, configuration };
  });
  assert.equal(refreshes, 1);
  assert.equal(configurations, 1);
  assert.equal(result.error, undefined);
  assert.equal(result.state.configuration.selected, codex);
  assert.deepEqual(result.state.configuration.routes, [{ model: codex, providers: ['codex'], charging: 'subscription' }]);
});

test('an unavailable route reports its current error after refreshing', async () => {
  const refreshed = state();
  refreshed.catalog.push({ id: codex, name: 'GPT-6-Astra', observedAt: '', modalities: [], intelligence: null,
    endpoints: [], error: 'Sign in to Codex with your ChatGPT account.' });
  const result = await selectModelRoute(state(), codex, async () => refreshed, async () => { throw new Error('Must not configure'); });
  assert.equal(result.error, 'Sign in to Codex with your ChatGPT account.');
  assert.equal(result.state, refreshed);
});

test('selecting the verified free router creates an explicit route without a synthetic endpoint', async () => {
  const refreshed = state();
  refreshed.catalog.push({ id: 'openrouter/free', name: 'Free models', observedAt: '', modalities: ['text'], intelligence: null, endpoints: [],
    router: { kind: 'free-models', price: { input: 0, output: 0, baseFree: true, other: {} }, parameters: ['tools'] } });
  const result = await selectModelRoute(state(), 'openrouter/free', async () => refreshed, async configuration => ({ ...refreshed, configuration: validateConfiguration(configuration) }));
  assert.equal(result.error, undefined);
  assert.deepEqual(result.state.configuration.routes, [{ model: 'openrouter/free', providers: [], routing: 'free-models', charging: 'free' }]);
  assert.equal(result.state.configuration.selected, 'openrouter/free');
  assert.deepEqual(result.state.catalog[0]?.endpoints, []);
});

test('router pricing uses verified model metadata and leaves missing prices unpublished', () => {
  const price = { input: 0, output: 0, baseFree: true, other: {} };
  assert.equal(routerTokenPrice(price, 'input'), '$0');
  assert.equal(routerTokenPrice(price, 'output'), '$0');
  assert.equal(routerTokenPrice({ ...price, input: null }, 'input'), 'Not published');
});

test('selecting an OpenRouter model uses automatic providers and preserves reasoning', async () => {
  const initial = state(), model = 'z-ai/glm-5.3-flash';
  initial.configuration.routes = [{ model, providers: ['old-pin'], charging: 'paid', reasoningEffort: 'high' }];
  const result = await selectModelRoute(initial, model, async () => { throw new Error('Configured routes do not need catalog refresh'); }, async configuration => ({ ...initial, configuration }));
  assert.deepEqual(result.state.configuration.routes, [{ model, providers: [], providerSelection: 'automatic', charging: 'paid', reasoningEffort: 'high' }]);
});

test('a newly selected OpenRouter model does not pin the first listed endpoint', async () => {
  const initial = state(), model = 'z-ai/glm-5.3-flash';
  initial.catalog.push({ id: model, name: 'GLM 5.3 Flash', observedAt: '', modalities: ['text'], intelligence: null,
    endpoints: [{ provider: 'first', name: 'First provider', parameters: ['tools'], contextLength: 32000, price: { input: 0.000001, output: 0.000002, baseFree: false, other: {} } }] });
  const result = await selectModelRoute(initial, model, async () => initial, async configuration => ({ ...initial, configuration }));
  assert.deepEqual(result.state.configuration.routes, [{ model, providers: [], providerSelection: 'automatic', charging: 'paid' }]);
});

test('every saved OpenRouter model migrates stale provider pins without changing model or reasoning', () => {
  const routes = modelChoices.filter(choice => choice.id !== 'openrouter/free').map(choice => ({ model: choice.id, providers: ['old-pin'], charging: 'paid' as const, reasoningEffort: 'high' as const }));
  const configuration = validateConfiguration({ version: 1, selected: routes[0]!.model, routes, embedding: null });
  assert.equal(configuration.selected, routes[0]!.model);
  assert.equal(configuration.routes.length, routes.length);
  assert.ok(configuration.routes.every(route => route.providerSelection === 'automatic' && route.providers.length === 0 && route.reasoningEffort === 'high'));
});
