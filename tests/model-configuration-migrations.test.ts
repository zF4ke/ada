import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfiguration } from '../apps/server/src/models/configuration.ts';
import { codexSolChoice, modelChoices, defaultFreeRoute, localChoice } from '../packages/protocol/src/models.ts';

const retiredSol = { model: 'codex/gpt-6-sol', providers: ['codex'], charging: 'subscription', effort: 'high' };
const retiredFree = { model: 'qwen/qwen3.8-27b:free', providers: ['modelrun/fp4'], charging: 'free' };
const sol = { model: codexSolChoice.id, providers: ['codex'], charging: 'subscription', effort: 'low' };

test('retired Sol selection migrates without overwriting existing 6.1 reasoning or mutating saved input', () => {
  const saved = { version: 1, selected: retiredSol.model, routes: [retiredSol, sol], embedding: null };
  const before = JSON.stringify(saved), migrated = validateConfiguration(saved);
  assert.equal(migrated.selected, codexSolChoice.id);
  assert.deepEqual(migrated.routes, [sol]);
  assert.equal(JSON.stringify(saved), before);
  assert.deepEqual(validateConfiguration(migrated), migrated);
});

test('replacing the vanished free route preserves subscription selection, local settings and embedding generation', () => {
  const local = { baseUrl: 'http://127.0.0.1:1234/v1', model: 'saved-model', contextLength: 32768, maxOutputTokens: 2048, images: false };
  const embedding = { model: 'openai/text-embedding-3-small', dimensions: 1536, generation: 'retained', providers: ['openai'] };
  const migrated = validateConfiguration({ version: 1, selected: sol.model, routes: [retiredFree, sol,
    { model: localChoice.id, providers: ['local'], charging: 'local' }], local, localModels: [local], embedding });
  assert.equal(migrated.selected, sol.model);
  assert.deepEqual(migrated.routes[0], defaultFreeRoute());
  assert.deepEqual(migrated.routes[1], sol);
  assert.deepEqual(migrated.local, local);
  assert.deepEqual(migrated.localModels, [local]);
  assert.deepEqual(migrated.embedding, embedding);
});

test('selected retired routes receive their supported successors and retain valid reasoning', () => {
  const free = validateConfiguration({ version: 1, selected: retiredFree.model, routes: [retiredFree], embedding: null });
  assert.equal(free.selected, modelChoices[0].id);
  assert.deepEqual(free.routes[0], defaultFreeRoute());
  const subscription = validateConfiguration({ version: 1, selected: retiredSol.model, routes: [retiredSol], embedding: null });
  assert.equal(subscription.selected, codexSolChoice.id);
  assert.equal(subscription.routes[0]?.effort, 'high');
});

test('retirement cannot disguise invalid subscription or paid provider routes', () => {
  for (const route of [{ ...retiredSol, charging: 'free' }, { ...retiredSol, providers: ['openai'] }, { ...retiredFree, charging: 'paid' }]) {
    assert.throws(() => validateConfiguration({ version: 1, selected: route.model, routes: [route], embedding: null }));
  }
});

test('an explicit modern OpenRouter route is not mistaken for an old picker migration', () => {
  const route = { model: retiredFree.model, providers: [], charging: 'free', providerSelection: 'automatic' };
  const configuration = { version: 1, selected: route.model, routes: [route], embedding: null };
  assert.deepEqual(validateConfiguration(configuration), configuration);
});
