import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { ModelService } from '../apps/server/src/models/service.ts';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import { ModelCredentials } from '../apps/server/src/models/credentials.ts';
import { OpenRouter } from '../apps/server/src/models/openrouter.ts';
import { modelOutputReserve } from '../apps/server/src/models/context-limits.ts';
import { modelChoices } from '../packages/protocol/src/models.ts';
import { Persistence } from '../apps/server/src/persistence.ts';

test('automatic cloud routes obtain conservative capacity without reserving advertised output or dispatching inference', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada model capacity ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const model = 'meta/muse-spark-1.3-contributor', pricing = { prompt: '0', completion: '0' }, parameters = ['tools', 'tool_choice'];
  const metadataRequests: string[] = [];
  const catalog = new ModelCatalog(async url => {
    metadataRequests.push(new URL(String(url)).pathname);
    return String(url).endsWith('/models')
      ? Response.json({ data: modelChoices.map(choice => ({ id: choice.id, architecture: { input_modalities: ['text'] }, pricing, supported_parameters: parameters })) })
      : Response.json({ data: { endpoints: [
      { tag: 'large', context_length: 1048576, max_completion_tokens: 943718, pricing, supported_parameters: parameters },
      { tag: 'small', context_length: 524288, max_completion_tokens: 65536, pricing, supported_parameters: parameters },
      ] } });
  });
  let inferenceCalls = 0;
  const service = new ModelService(persistence, directory, catalog, new OpenRouter(async () => { inferenceCalls++; throw new Error('No inference expected.'); }), new ModelCredentials(directory, 'fixture-key'));
  try {
    await persistence.saveModelConfiguration({ version: 1, selected: model, embedding: null,
      routes: [{ model, providers: [], providerSelection: 'automatic', charging: 'paid' }] });
    await service.initialize(false);
    const limits = await service.contextLimits(model);
    assert.deepEqual(limits, { contextLength: 524288, maxOutputTokens: 65536 });
    assert.equal(modelOutputReserve(limits), 2048);
    assert.deepEqual(metadataRequests, ['/api/v1/models', `/api/v1/models/${model}/endpoints`], 'Capacity lookup must not fetch unrelated providers or embedding metadata.');
    assert.equal(await service.contextWindow(model), 524288);
    assert.equal(metadataRequests.length, 2, 'Cached valid capacity does not launch another metadata request.');
    assert.equal(inferenceCalls, 0);
  } finally {
    await service.close(); await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada model capacity '));
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
