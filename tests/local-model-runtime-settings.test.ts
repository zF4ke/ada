import assert from 'node:assert/strict';
import test from 'node:test';
import { localModelDefaults } from '../packages/protocol/src/local-model-settings.ts';
import { loadedLocalContext, localModelRuntimeSettings } from '../packages/protocol/src/local-model-runtime-settings.ts';

test('loaded context overrides a manual budget without changing output or sampling', () => {
  const configuration = localModelDefaults({ model: 'loaded-alias', maxOutputTokens: 4096, generationProfile: 'qwen35' });
  const result = localModelRuntimeSettings(configuration, { id: 'loaded-alias', loaded: true, contextLength: 2048, maximumContextLength: 262144, images: true }, false);
  assert.equal(result.contextLength, 2048);
  assert.equal(result.maxOutputTokens, 4096);
  assert.equal(result.generationProfile, 'qwen35');
  assert.equal(result.images, true);
  assert.equal(configuration.contextLength, 32768);
});

test('saved image opt-out survives native model capability discovery', () => {
  const configuration = localModelDefaults({ model: 'vision-model', images: false });
  assert.equal(localModelRuntimeSettings(configuration, { id: 'vision-model', loaded: true, images: true }, true).images, false);
});

test('unloaded metadata and another alias cannot supply the loaded context', () => {
  const configuration = localModelDefaults({ model: 'selected-alias', contextLength: 8192 });
  assert.equal(localModelRuntimeSettings(configuration, { id: 'selected-alias', loaded: false, contextLength: 16384, maximumContextLength: 262144 }, false).contextLength, 8192);
  assert.equal(localModelRuntimeSettings(configuration, { id: 'different-alias', loaded: true, contextLength: 16384, images: true }, false).contextLength, 8192);
  assert.equal(localModelRuntimeSettings(configuration, { id: 'different-alias', loaded: true, contextLength: 16384, images: true }, false).images, false);
  assert.equal(loadedLocalContext({ id: 'selected-alias', loaded: true, maximumContextLength: 262144 }), undefined);
});
