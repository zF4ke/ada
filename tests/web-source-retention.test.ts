import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import Database from 'better-sqlite3';
import { ConversationStore } from '../apps/server/src/store.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import type { SourceDocument } from '../apps/server/src/work/web-sources.ts';

type Ref = { recordId: string; revisionId: string };
type Retained = { source: Ref; original: Ref & { hash: string; bytes: number } };
type Read = { ok: boolean; status: number; requestedUrl: string; retrievedAt: string; retained: Retained; text?: string; matches?: unknown[] };
async function fixture(run: (f: { store: ConversationStore; db: Database.Database; persistence: Persistence; tools: LocalTools; base: string; requests(): number }) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada web retention ')), path = join(directory, 'ada.sqlite');
  const store = new ConversationStore(path), db = new Database(path);
  // Exercise source implementations without loading the compiled persistence worker.
  const persistence = Object.create(Persistence.prototype) as Persistence;
  persistence.knowledge = async (method, ...args) => Reflect.apply(store.knowledge[method], store.knowledge, args);
  persistence.context = async (method, ...args) => Reflect.apply(store.context[method], store.context, args);
  persistence.work = async (method, ...args) => Reflect.apply(store.work[method], store.work, args);
  const tools = new LocalTools(directory, new WindowsProcess(resolve('dist/server/AdaJob.exe')));
  let requests = 0;
  const server = createServer((request, response) => {
    requests++;
    if (request.url === '/redirect') { response.writeHead(302, { Location: '/page' }).end(); return; }
    if (request.url === '/blocked') { response.writeHead(403).end(); return; }
    if (request.url === '/json') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ items: [{ a: 'same', b: 'same' }] })); return; }
    response.setHeader('Content-Type', 'text/html'); response.end('<html><title>Fixture</title><main><p class="a">Exact evidence. ' + 'Unchanged document. '.repeat(100) + '</p><p class="b">Exact evidence.</p></main></html>');
  });
  try {
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done));
    await run({ store, db, persistence, tools, base: `http://127.0.0.1:${(server.address() as { port: number }).port}`, requests: () => requests });
  } finally {
    await tools.close(); server.closeAllConnections(); await new Promise<void>(done => server.close(() => done()));
    db.close(); store.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada web retention '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
const count = (db: Database.Database, table: string) => (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const sources = (value: { value: unknown }) => (value.value as { sources: Read[] }).sources;

test('offset, find and concurrent HTTP attempts reuse one immutable same-task source and raw pair', async () => fixture(async ({ store, db, tools, persistence, base, requests }) => {
  const task = randomUUID(), signal = new AbortController().signal;
  const first = sources(await tools.readWebSources(persistence, task, { sources: [{ url: base + '/page', characters: 500 }] }, signal))[0]!;
  await delay(3);
  const next = sources(await tools.readWebSources(persistence, task, { sources: [{ url: base + '/redirect', offset: 700, characters: 500 }] }, signal))[0]!;
  assert.deepEqual(next.retained, first.retained);
  assert.notEqual(next.retrievedAt, first.retrievedAt); assert.equal(next.requestedUrl, base + '/redirect'); assert.notEqual(next.text, first.text);
  const concurrent = sources(await tools.readWebSources(persistence, task, { sources: [{ url: base + '/page', find: ['Exact'] }, { url: base + '/page', offset: 900 }] }, signal));
  assert.ok(concurrent.every(read => JSON.stringify(read.retained) === JSON.stringify(first.retained)));
  assert.ok(concurrent[0]!.matches?.length);
  assert.equal(requests(), 5, 'Reuse never suppresses a new HTTP attempt.');
  assert.equal(count(db, 'knowledge_record'), 2); assert.equal(count(db, 'source_identity'), 1); assert.equal(count(db, 'managed_asset'), 1);
  const retained = store.knowledge.inspect(first.retained.source.recordId)!;
  assert.equal(retained.number, 1); assert.ok(retained.content.kind === 'source');
  assert.equal(JSON.parse(retained.content.text).retrievedAt, first.retrievedAt);
  assert.equal(store.knowledge.lineage(first.retained.original.recordId, first.retained.original.revisionId).length, 1);
  const freshTask = randomUUID();
  const createdConcurrently = sources(await tools.readWebSources(persistence, freshTask, { sources: [{ url: base + '/page' }, { url: base + '/page', offset: 500 }] }, signal));
  assert.deepEqual(createdConcurrently[0]!.retained, createdConcurrently[1]!.retained);
  assert.notDeepEqual(createdConcurrently[0]!.retained, first.retained);
  assert.equal(count(db, 'knowledge_record'), 4); assert.equal(count(db, 'managed_asset'), 1);
}));

test('task, URL and extraction projections remain distinct even when raw bytes or selected text agree', async () => fixture(async ({ tools, persistence, base }) => {
  const task = randomUUID(), signal = new AbortController().signal;
  const read = async (url: string, projection = {}, taskId = task) => sources(await tools.readWebSources(persistence, taskId, { sources: [{ url, ...projection }] }, signal))[0]!.retained;
  const full = await read(base + '/page');
  assert.notDeepEqual(await read(base + '/other'), full);
  assert.notDeepEqual(await read(base + '/page', {}, randomUUID()), full);
  const a = await read(base + '/page', { selector: '.a' }), b = await read(base + '/page', { selector: 'main > .a' });
  assert.notDeepEqual(a, b, 'Selectors with equal output still describe different extraction scopes.');
  const jsonA = await read(base + '/json', { jsonPath: '/items', fields: ['a', 'b'] });
  const jsonB = await read(base + '/json', { jsonPath: '/items', fields: ['b', 'a'] });
  assert.notDeepEqual(jsonA, jsonB);
}));

function document(): SourceDocument {
  const text = 'Synthetic immutable evidence.', hash = createHash('sha256').update(text).digest('hex');
  return { requestedUrl: 'https://fixture.invalid/source', url: 'https://fixture.invalid/source', status: 200, contentType: 'text/plain', retrievedAt: '2026-10-27T00:00:00Z',
    hash, bytes: Buffer.byteLength(text), title: '', text, extraction: { version: 1, charset: 'utf-8' } };
}
function staged(store: ConversationStore, doc: SourceDocument) {
  const asset = { hash: doc.hash, bytes: doc.bytes }; store.knowledge.registerAsset({ ...asset, path: `fixture/${asset.hash}` }); return asset;
}
test('pair creation rolls back both records on an asset failure and later retries reuse the pair', async () => fixture(async ({ store, db }) => {
  const task = randomUUID(), doc = document(), asset = staged(store, doc);
  db.exec("CREATE TRIGGER reject_web_asset BEFORE INSERT ON knowledge_record WHEN NEW.kind='asset' BEGIN SELECT RAISE(ABORT,'synthetic asset failure'); END");
  assert.throws(() => store.knowledge.retainWebDocument(task, doc, asset), /synthetic asset failure/);
  assert.equal(count(db, 'knowledge_record'), 0); assert.equal(count(db, 'source_identity'), 0);
  db.exec('DROP TRIGGER reject_web_asset');
  const retained = store.knowledge.retainWebDocument(task, doc, asset);
  assert.deepEqual(store.knowledge.retainWebDocument(task, { ...doc, status: 206, retrievedAt: '2026-10-28T00:00:00Z' }, asset), retained);
  assert.equal(count(db, 'knowledge_record'), 2);
}));

test('content and provenance identities ignore timestamps but separate changed bytes, text, decoding and retrieval routes', async () => fixture(async ({ store }) => {
  const task = randomUUID(), doc = document(), asset = staged(store, doc);
  const first = store.knowledge.retainWebDocument(task, doc, asset);
  assert.deepEqual(store.knowledge.retainWebDocument(task, { ...doc, url: 'https://FIXTURE.invalid:443/source#section' }, asset), first);
  const changed = { ...doc, hash: 'b'.repeat(64) };
  assert.notDeepEqual(store.knowledge.retainWebDocument(task, changed, staged(store, changed)), first);
  assert.notDeepEqual(store.knowledge.retainWebDocument(task, { ...doc, text: 'A different extraction of unchanged bytes.' }, asset), first);
  assert.notDeepEqual(store.knowledge.retainWebDocument(task, { ...doc, extraction: { version: 1, charset: 'windows-1252' } }, asset), first);
  const hosted = { ...doc, retrieval: { provider: 'jina-reader' as const, transportUrl: 'https://r.jina.ai/https://fixture.invalid/source', transportStatus: 200, directStatus: 403 as const,
    upstreamStatus: null, freshness: 'unverified' as const, format: 'hosted-markdown' as const, qualification: 'Synthetic hosted copy.' } };
  const copy = store.knowledge.retainWebDocument(task, hosted, asset);
  assert.notDeepEqual(copy, first);
  const retained = store.knowledge.inspect(copy.original.recordId)!;
  assert.ok(retained.content.kind === 'asset'); assert.equal(retained.content.name, 'Hosted reader response');
  assert.match(retained.content.purpose, /Jina Reader transport response.*https:\/\/r\.jina\.ai/);
  assert.deepEqual(store.knowledge.retainWebDocument(task, { ...hosted, retrievedAt: '2026-10-28T00:00:00Z' }, asset), copy);
}));

test('erased sources and independently erased originals cannot be recreated after deletion files finish', async () => fixture(async ({ store, db }) => {
  for (const root of ['source', 'original'] as const) {
    const task = randomUUID(), doc = { ...document(), url: `https://fixture.invalid/${root}` }, asset = staged(store, doc);
    const retained = store.knowledge.retainWebDocument(task, doc, asset);
    const plan = store.deletionPlan([retained[root].recordId]), id = randomUUID();
    store.eraseKnowledge(id, [retained[root].recordId], plan.fingerprint);
    assert.throws(() => store.knowledge.retainWebDocument(task, doc, asset), /deleted|unavailable|deletion/i);
    store.finishDeletionFiles(id, null);
    assert.throws(() => store.knowledge.retainWebDocument(task, { ...doc, retrievedAt: '2026-10-28T00:00:00Z' }, asset), /deleted|unavailable|available/i);
    assert.equal(store.knowledge.inspect(retained[root].recordId), undefined);
  }
  assert.equal(count(db, 'knowledge_record'), 4, 'Erasure never mints replacement identities.');
}));

test('stopped claims cannot create or reuse retained web evidence', async () => fixture(async ({ store, db }) => {
  const taskId = randomUUID(); store.work.apply({ commandId: randomUUID(), kind: 'start', taskId, goal: 'Read public evidence.', model: 'fixture' });
  const claim = store.work.claim()!, attemptId = randomUUID();
  store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'read_web_sources', request: { sources: [{ url: document().url }] }, resources: [] }, attemptId);
  const doc = document(), asset = staged(store, doc);
  assert.throws(() => store.context.retainWebDocument(claim, attemptId, { ...doc, requestedUrl: 'https://fixture.invalid/unadmitted' }, asset), /admitted/);
  assert.equal(count(db, 'knowledge_record'), 0);
  store.context.retainWebDocument(claim, attemptId, doc, asset);
  store.work.apply({ commandId: randomUUID(), kind: 'stop', taskId, revision: claim.revision });
  assert.throws(() => store.context.retainWebDocument(claim, attemptId, doc, asset), /stopped|superseded|claim/i);
  assert.throws(() => store.context.retainWebDocument(claim, attemptId, { ...doc, text: 'Different output.' }, asset), /stopped|superseded|claim/i);
  assert.equal(count(db, 'knowledge_record'), 2);
}));

test('cancellation during asset staging prevents any source pair from being published', async () => fixture(async ({ tools, persistence, db, base }) => {
  const controller = new AbortController(), original = persistence.knowledge.bind(persistence);
  persistence.knowledge = async (method, ...args) => {
    const result = await Reflect.apply(original, persistence, [method, ...args]);
    if (method === 'registerAsset') controller.abort(new Error('synthetic staging stop'));
    return result;
  };
  await assert.rejects(tools.readWebSources(persistence, randomUUID(), { sources: [{ url: base + '/page' }] }, controller.signal), /synthetic staging stop/);
  assert.equal(count(db, 'knowledge_record'), 0);
}));

test('failed HTTP attempts preserve their receipt without publishing a document', async () => fixture(async ({ tools, persistence, db, base }) => {
  const response = await tools.readWebSources(persistence, randomUUID(), { sources: [{ url: base + '/blocked' }] }, new AbortController().signal);
  assert.equal(response.outcome, 'failed');
  const failure = sources(response)[0]!;
  assert.equal(failure.ok, false); assert.equal(failure.status, 403); assert.equal(failure.requestedUrl, base + '/blocked');
  assert.ok(Date.parse(failure.retrievedAt)); assert.equal(failure.retained, undefined);
  assert.equal(count(db, 'knowledge_record'), 0);
}));
