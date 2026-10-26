import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelCatalog } from '../apps/server/src/models/catalog.ts';
import { embeddingCandidate } from '../packages/protocol/src/models.ts';

const model = { id: embeddingCandidate, name: 'Embedding fixture', architecture: { input_modalities: ['text'] } };
const endpoint = { tag: 'openai', status: 0, pricing: { prompt: '0.00000002', completion: '0' } };

test('memory search metadata loads independently and concurrent refreshes share one lookup', async () => {
  const paths: string[] = [];
  const catalog = new ModelCatalog(async url => {
    const path = new URL(String(url)).pathname; paths.push(path);
    if (path === '/api/v1/embeddings/models') return Response.json({ data: [model] });
    assert.equal(path, `/api/v1/models/${embeddingCandidate}/endpoints`);
    return Response.json({ data: { endpoints: [endpoint] } });
  });
  const [first, second] = await Promise.all([catalog.refreshEmbedding(), catalog.refreshEmbedding()]);
  assert.equal(paths.length, 2); assert.deepEqual(first, second); assert.equal(first.error, undefined);
  assert.equal(first.endpoints[0]!.price.input, 0.00000002);
  assert.deepEqual(catalog.readEmbedding(), first);
});

test('a failed price refresh remains retryable and never authorizes from its cached price', async () => {
  let failing = false;
  const catalog = new ModelCatalog(async url => {
    assert.ok(!String(url).endsWith('/embeddings'), 'Metadata refresh must not generate embeddings.');
    if (failing) return Response.json({ error: 'Unavailable' }, { status: 503 });
    return String(url).endsWith('/embeddings/models') ? Response.json({ data: [model] }) : Response.json({ data: { endpoints: [endpoint] } });
  });
  await catalog.refreshEmbedding(); failing = true;
  assert.equal((await catalog.refreshEmbedding()).error, 'Metadata unavailable');
  await assert.rejects(catalog.admitEmbedding({ model: embeddingCandidate, providers: ['openai'], dimensions: 1536, generation: 'same-index' }));
  failing = false;
  assert.equal((await catalog.refreshEmbedding()).error, undefined);
  assert.deepEqual(await catalog.admitEmbedding({ model: embeddingCandidate, providers: ['openai'], dimensions: 1536, generation: 'same-index' }), { only: ['openai'], order: ['openai'], allow_fallbacks: false, require_parameters: true });
});
