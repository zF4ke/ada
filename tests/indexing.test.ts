import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ModelError } from '../apps/server/src/models/json.ts';
import { SemanticIndex } from '../apps/server/src/knowledge/indexer.ts';
import { defaultConfiguration } from '../apps/server/src/models/service.ts';
import { segmentText } from '../apps/server/src/knowledge/segments.ts';
import { KnowledgeSearch } from '../apps/server/src/knowledge/search.ts';
import * as vectorExtension from 'sqlite-vec';

const embedding = { model: 'openai/text-embedding-3-small', dimensions: 2, generation: 'segments-test', providers: ['fixture'] };
async function directory() { return mkdtemp(join(tmpdir(), 'Ada indexing ')); }
async function cleanup(path: string) {
  assert.equal(dirname(resolve(path)), resolve(tmpdir())); assert.ok(basename(path).startsWith('Ada indexing '));
  await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
async function until(predicate: () => Promise<boolean>, timeout = 5000) {
  const end = Date.now() + timeout;
  while (!await predicate()) { if (Date.now() > end) throw new Error('Expected indexing state did not arrive.'); await new Promise(resolve => setTimeout(resolve, 10)); }
}
function plan(store: ConversationStore) {
  const pending = store.indexing.plan(embedding.generation);
  for (const source of pending.sources ?? []) store.indexing.project(embedding.generation, source.revisionId, source.hash, segmentText(source.body));
  return pending.batch ? pending : store.indexing.plan(embedding.generation);
}

test('semantic retrieval uses indexed projection lookups without changing ranking or deletion coverage', async t => {
  const dir = await directory(), path = join(dir, 'ada.sqlite'), store = new ConversationStore(path), observer = new Database(path);
  try {
    vectorExtension.load(observer);
    store.saveModelConfiguration({ ...defaultConfiguration(), embedding });
    const records = [0, 1, 2].map(index => store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(),
      source: { kind: 'source', origin: 'owner', text: `Independent evidence ${index}.` } }));
    const job = plan(store).batch!;
    store.indexing.begin(job.id);
    const vectors = new Map(records.map((record, index) => [record.revisionId, [[1, 0], [0, 1], [-1, 0]][index]!]));
    store.indexing.finish(job.id, embedding.generation, job.items.map(item => vectors.get(item.revisionId)!));
    const statements = t.mock.method(observer, 'prepare');
    const search = new KnowledgeSearch(observer, store.knowledge);
    const result = search.query({ text: '', embedding: { generation: embedding.generation, vector: [1, 0] } });
    assert.deepEqual(result.candidates.map(candidate => candidate.record.recordId), records.map(record => record.recordId));
    assert.equal(result.coverage.embedded, 3);
    const sql = statements.mock.calls.map(call => call.arguments[0]).find(sql => sql.includes('AS distance') && sql.includes('FROM eligible e JOIN knowledge_search_record'))!;
    assert.ok(sql);
    const parameters = { generation: embedding.generation, query: Buffer.from(new Float32Array([1, 0]).buffer),
      at: new Date().toISOString(), taskId: null, application: null, capturedAfter: null, capturedBefore: null };
    const queryPlan = observer.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(parameters) as { detail: string }[];
    assert.ok(!queryPlan.some(step => /^SCAN s$/.test(step.detail)), 'Semantic ranking must not rescan the search projection for every segment.');
    assert.deepEqual(observer.prepare(sql).all(parameters), observer.prepare(sql.replace('AS MATERIALIZED', 'AS')).all(parameters));
    observer.prepare('UPDATE knowledge_record SET deleted_at=? WHERE record_id=?').run(new Date().toISOString(), records[1]!.recordId);
    const after = search.query({ text: '', embedding: { generation: embedding.generation, vector: [1, 0] } });
    assert.equal(after.coverage.embedded, 2);
    assert.deepEqual(after.candidates.map(candidate => candidate.record.recordId), [records[0]!.recordId, records[2]!.recordId]);
  } finally { observer.close(); store.close(); await cleanup(dir); }
});

test('segmented indexes retain valid batch results, discard revised sources, and never double-count overlap', async () => {
  const dir = await directory(), path = join(dir, 'ada.sqlite'), store = new ConversationStore(path), observer = new Database(path);
  try {
    store.saveModelConfiguration({ ...defaultConfiguration(), embedding });
    const source = { kind: 'source' as const, origin: 'owner' as const, text: ' x'.repeat(9000) + '\nThe only final fact.', external: { namespace: 'fixture', id: 'long' } };
    const first = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source });
    const retained = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Other evidence.' } });
    const job = plan(store).batch!;
    assert.ok(job.items.length > 2); assert.ok(job.input.some(text => text.endsWith('The only final fact.')));
    store.indexing.begin(job.id);
    store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), baseRevisionId: first.revisionId, source: { ...source, text: 'Revised final fact.' } });
    const vectors = job.input.map(() => [1, 0]);
    const result = store.indexing.finish(job.id, embedding.generation, vectors);
    assert.equal(result.retained, 1); assert.equal(result.discarded, job.items.length - 1);
    assert.deepEqual(store.indexing.finish(job.id, embedding.generation, vectors), result);
    const query = store.search.query({ text: '', embedding: { generation: embedding.generation, vectors: [[1, 0], [0, 1]] } });
    assert.equal(store.knowledge.recordProcessing(first.recordId, embedding.generation)?.search.projected, false, 'Old revision coverage is not displayed for the new source.');
    assert.deepEqual(query.candidates.map(item => item.record.recordId), [retained.recordId]);
    assert.equal(query.coverage.embedded, 1);
    observer.prepare('UPDATE knowledge_record SET deleted_at=? WHERE record_id=?').run(new Date().toISOString(), retained.recordId);
    assert.equal(store.search.query({ text: '', embedding: { generation: embedding.generation, vector: [1, 0] } }).coverage.embedded, 0);
  } finally { observer.close(); store.close(); await cleanup(dir); }
});

test('interrupted indexing recovers bounded attempts with separate identities and preserves success', async () => {
  const dir = await directory(), path = join(dir, 'ada.sqlite'); let store = new ConversationStore(path);
  try {
    store.saveModelConfiguration({ ...defaultConfiguration(), embedding });
    const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Index this exact source.' } });
    const first = plan(store).batch!; store.indexing.begin(first.id);
    store.close(); store = new ConversationStore(path); store.indexing.recover();
    const resumed = store.indexing.plan(embedding.generation).batch!;
    assert.notEqual(resumed.id, first.id);
    assert.deepEqual(resumed.items, first.items);
    assert.deepEqual(store.knowledge.recordProcessing(source.recordId, 'another-generation')!.search.errors, []);
    const retry = resumed;
    assert.notEqual(retry.id, first.id); assert.deepEqual(retry.items, first.items);
    store.indexing.begin(retry.id); store.indexing.finish(retry.id, embedding.generation, [[1, 0]]);
    assert.equal(store.indexing.status(embedding.generation).indexed, 1);
    assert.deepEqual(store.knowledge.recordProcessing(source.recordId, embedding.generation)!.search.errors, []);
  } finally { store.close(); await cleanup(dir); }
});

test('partial source embeddings remain searchable without claiming complete coverage', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    store.saveModelConfiguration({ ...defaultConfiguration(), embedding });
    const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: ' x'.repeat(26_000) } });
    const first = plan(store).batch!;
    assert.equal(first.items.length, 32);
    store.indexing.begin(first.id); store.indexing.finish(first.id, embedding.generation, first.input.map(() => [1, 0]));
    const query = () => store.search.query({ text: '', embedding: { generation: embedding.generation, vector: [1, 0] } });
    const partial = query();
    const coverage = store.knowledge.recordProcessing(source.recordId, embedding.generation)!.search;
    assert.equal(coverage.indexed, 32); assert.ok(coverage.segments > coverage.indexed);
    assert.equal(partial.candidates[0]?.record.recordId, source.recordId);
    assert.equal(partial.coverage.embedded, 0);
    assert.equal(partial.coverage.limited, true);
    const remaining = plan(store).batch!;
    store.indexing.begin(remaining.id); store.indexing.finish(remaining.id, embedding.generation, remaining.input.map(() => [1, 0]));
    assert.equal(query().coverage.embedded, 1);
    assert.equal(query().coverage.limited, false);
  } finally { store.close(); await cleanup(dir); }
});

test('explicit retry reschedules a failed projection without touching successful source segments', async () => {
  const dir = await directory(), store = new ConversationStore(join(dir, 'ada.sqlite'));
  try {
    store.saveModelConfiguration({ ...defaultConfiguration(), embedding });
    store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Retry the complete source.' } });
    const source = store.indexing.plan(embedding.generation).sources![0]!;
    store.indexing.project(embedding.generation, source.revisionId, source.hash, [], 'Temporary worker failure.');
    assert.equal(store.indexing.plan(embedding.generation).more, false);
    store.indexing.retry(embedding.generation);
    assert.equal(store.indexing.plan(embedding.generation).sources?.[0]?.revisionId, source.revisionId);
    const batch = plan(store).batch!;
    store.indexing.begin(batch.id); store.indexing.finish(batch.id, embedding.generation, [[1, 0]]);
    store.indexing.retry(embedding.generation);
    assert.equal(store.indexing.plan(embedding.generation).more, false);
    assert.equal(store.indexing.status(embedding.generation).indexed, 1);
  } finally { store.close(); await cleanup(dir); }
});

test('the indexing worker and cached query search use one generation without recurring idle inference', async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ ...defaultConfiguration(), embedding });
  let calls = 0;
  class Models extends EventEmitter {
    state() { return { configured: true, configuration: { ...defaultConfiguration(), embedding }, catalog: [], embeddingMetadata: null, liveVerified: [] }; }
    async embed(_id: string, input: string[], signal: AbortSignal, expected?: string) {
      signal.throwIfAborted(); assert.equal(expected, embedding.generation); calls++;
      return { ...embedding, vectors: input.map(text => text.includes('garden') ? [1, 0] : [0, 1]), usage: { inputTokens: 10, outputTokens: 0, cost: 0, accounting: 'observed' as const } };
    }
  }
  const service = new SemanticIndex(persistence, new Models());
  try {
    const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'A garden journal.' } });
    await service.initialize();
    await until(async () => (await service.status())?.indexed === 1);
    const first = await service.query({ text: 'garden plans' }, new AbortController().signal);
    const again = await service.query({ text: 'garden plans' }, new AbortController().signal);
    assert.deepEqual(again, first); assert.equal(calls, 2);
    const result = await persistence.search('query', first);
    assert.ok(result.candidates.some(item => item.record.recordId === source.recordId && item.reasons.includes('semantic')));
    service.kick(); await new Promise(resolve => setTimeout(resolve, 50)); assert.equal(calls, 2);
  } finally { await service.close(); await persistence.close(); await cleanup(dir); }
});

test('shared query cancellation preserves other callers and transient failures have a bounded cooldown', async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ ...defaultConfiguration(), embedding });
  let calls = 0, aborted = 0, release: () => void = () => {};
  class Models extends EventEmitter {
    state() { return { configured: true, configuration: { ...defaultConfiguration(), embedding }, catalog: [], embeddingMetadata: null, liveVerified: [] }; }
    async embed(_id: string, input: string[], signal: AbortSignal) {
      calls++;
      if (input[0] === 'failure') throw new Error('Fixture provider outage.');
      await new Promise<void>((resolve, reject) => {
        const stop = () => { aborted++; reject(signal.reason); };
        release = () => { signal.removeEventListener('abort', stop); resolve(); };
        if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
      });
      return { ...embedding, vectors: input.map(() => [1, 0]), usage: { inputTokens: 1, outputTokens: 0, cost: 0, accounting: 'observed' as const } };
    }
  }
  const service = new SemanticIndex(persistence, new Models());
  try {
    await service.initialize();
    const first = new AbortController(), second = new AbortController();
    const abandoned = service.query({ text: 'same query' }, first.signal);
    const retained = service.query({ text: 'same query' }, second.signal);
    const cancelled = assert.rejects(abandoned, /abort/i);
    await until(async () => calls === 1); first.abort(); await cancelled;
    assert.equal(aborted, 0); release(); assert.ok((await retained).embedding); assert.equal(calls, 1);
    const alone = new AbortController(), last = service.query({ text: 'alone query' }, alone.signal);
    const stopped = assert.rejects(last, /abort/i);
    await until(async () => calls === 2); alone.abort(); await stopped;
    await until(async () => aborted === 1);
    const failed = await service.query({ text: 'failure' }, new AbortController().signal);
    assert.match(failed.semanticError!, /provider outage/);
    await service.query({ text: 'failure' }, new AbortController().signal); assert.equal(calls, 5);
    await service.retry(); await service.query({ text: 'failure' }, new AbortController().signal); assert.equal(calls, 8);
  } finally { await service.close(); await persistence.close(); await cleanup(dir); }
});

test('switching the embedding generation cancels old work without caching its aborted query', async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  let configured = embedding, oldRequests = 0, cancelled = 0;
  await persistence.saveModelConfiguration({ ...defaultConfiguration(), embedding });
  class Models extends EventEmitter {
    state() { return { configured: true, configuration: { ...defaultConfiguration(), embedding: configured }, catalog: [], embeddingMetadata: null, liveVerified: [] }; }
    async embed(_id: string, input: string[], signal: AbortSignal, expected?: string) {
      if (expected === embedding.generation) {
        oldRequests++;
        await new Promise<void>((_resolve, reject) => {
          const stop = () => { cancelled++; reject(signal.reason); };
          if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
        });
      }
      return { ...configured, vectors: input.map(() => [1, 0]), usage: { inputTokens: 1, outputTokens: 0, cost: 0, accounting: 'observed' as const } };
    }
  }
  const models = new Models(), service = new SemanticIndex(persistence, models);
  try {
    await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Generation change fixture.' } });
    await service.initialize();
    const oldQuery = service.query({ text: 'find the fixture' }, new AbortController().signal);
    await until(async () => oldRequests === 2);
    configured = { ...embedding, generation: 'replacement-generation' };
    await persistence.saveModelConfiguration({ ...defaultConfiguration(), embedding: configured });
    models.emit('configuration');
    assert.match((await oldQuery).semanticError!, /abort/i);
    await until(async () => (await service.status())?.indexed === 1);
    assert.equal(cancelled, 2);
    assert.equal((await persistence.indexing('status', embedding.generation)).queryErrors.length, 0);
    assert.equal((await service.query({ text: 'find the fixture' }, new AbortController().signal)).embedding?.generation, configured.generation);
  } finally { await service.close(); await persistence.close(); await cleanup(dir); }
});

test('transient query failures recover after cooldown while authentication failures remain explicit', async () => {
  const dir = await directory(), path = join(dir, 'ada.sqlite'), persistence = new Persistence(path); await persistence.ready;
  await persistence.saveModelConfiguration({ ...defaultConfiguration(), embedding });
  let calls = 0, outage = true;
  class Models extends EventEmitter {
    state() { return { configured: true, configuration: { ...defaultConfiguration(), embedding }, catalog: [], embeddingMetadata: null, liveVerified: [] }; }
    async embed(_id: string, input: string[]) {
      calls++;
      if (input[0] === 'authentication') throw new ModelError('authentication', 'Fixture token rejected.', false);
      if (outage) throw new ModelError('server', 'Fixture HTTP 503.', true);
      return { ...embedding, vectors: input.map(() => [1, 0]), usage: { inputTokens: 1, outputTokens: 0, cost: 0, accounting: 'observed' as const } };
    }
  }
  const service = new SemanticIndex(persistence, new Models()), observer = new Database(path);
  try {
    await service.initialize();
    assert.ok((await service.query({ text: 'recover me' }, new AbortController().signal)).semanticError); assert.equal(calls, 3);
    outage = false;
    assert.ok((await service.query({ text: 'recover me' }, new AbortController().signal)).semanticError); assert.equal(calls, 3);
    observer.prepare("UPDATE knowledge_query_vector SET retry_at='2000-01-01T00:00:00Z'").run();
    assert.ok((await service.query({ text: 'recover me' }, new AbortController().signal)).embedding); assert.equal(calls, 4);
    assert.ok((await service.query({ text: 'recover me' }, new AbortController().signal)).embedding); assert.equal(calls, 4);
    await service.query({ text: 'authentication' }, new AbortController().signal); assert.equal(calls, 5);
    observer.prepare("UPDATE knowledge_query_vector SET retry_at='2000-01-01T00:00:00Z'").run();
    await service.query({ text: 'authentication' }, new AbortController().signal); assert.equal(calls, 5);
  } finally { observer.close(); await service.close(); await persistence.close(); await cleanup(dir); }
});

test('query cancellation resumes successful segment batches without paying for them again', async () => {
  const dir = await directory(), persistence = new Persistence(join(dir, 'ada.sqlite')); await persistence.ready;
  await persistence.saveModelConfiguration({ ...defaultConfiguration(), embedding });
  let calls = 0, hold = true;
  class Models extends EventEmitter {
    state() { return { configured: true, configuration: { ...defaultConfiguration(), embedding }, catalog: [], embeddingMetadata: null, liveVerified: [] }; }
    async embed(_id: string, input: string[], signal: AbortSignal) {
      calls++;
      if (calls === 2 && hold) await new Promise<void>((_, reject) => {
        const stop = () => reject(signal.reason);
        if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
      });
      return { ...embedding, vectors: input.map(() => [1, 0]), usage: { inputTokens: 1, outputTokens: 0, cost: 0, accounting: 'observed' as const } };
    }
  }
  const service = new SemanticIndex(persistence, new Models());
  try {
    await service.initialize();
    const text = '過'.repeat(55_000), controller = new AbortController();
    const first = service.query({ text }, controller.signal), cancelled = assert.rejects(first, /abort/i);
    await until(async () => calls === 2, 30_000); controller.abort(); await cancelled;
    hold = false;
    const recovered = await service.query({ text }, new AbortController().signal);
    assert.ok(recovered.embedding); assert.equal(calls, 3, 'Only the abandoned second batch is sent again.');
    await service.query({ text }, new AbortController().signal); assert.equal(calls, 3);
    assert.equal((await persistence.indexing('status', embedding.generation)).queryErrors.length, 0);
  } finally { await service.close(); await persistence.close(); await cleanup(dir); }
});
