import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectModelRoute } from '../apps/desktop/src/renderer/model-selection.ts';
import type { ModelState } from '../packages/protocol/src/models.ts';

const codex = 'codex/gpt-6-astra';
const state = (): ModelState => ({ configured: true, liveVerified: [], embeddingMetadata: null, catalog: [],
  configuration: { version: 1, selected: 'qwen/qwen3.8-27b:free', routes: [], embedding: null } });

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
