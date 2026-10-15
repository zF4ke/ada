import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { Persistence } from '../apps/server/src/persistence.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { ImageInspector } from '../apps/server/src/work/images.ts';
import type { ModelAttempt, ModelState } from '../packages/protocol/src/models.ts';
import type { ChatMessage } from '../apps/server/src/models/request.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';

async function fixture(bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6nAAAAABJRU5ErkJggg==', 'base64')) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada images ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const asset = await new KnowledgeAssets(directory, persistence).stage(bytes);
  const source = await persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'observation', text: 'A fixture capture, not live application state.' } });
  const [record] = await persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
    content: { kind: 'asset', name: 'Fixture viewport', purpose: 'One captured viewport.', mediaType: 'image/png', ...asset }, links: [{ recordId: source.recordId, revisionId: source.revisionId, role: 'derived_from' }] }] });
  const state: ModelState = { configuration: { version: 1, selected: 'text', routes: [{ model: 'vision', charging: 'paid', providers: ['fixture'] }, { model: 'text', charging: 'free', providers: ['fixture'] }], embedding: null },
    catalog: [{ id: 'vision', name: 'Vision fixture', observedAt: new Date().toISOString(), modalities: ['text', 'image'], endpoints: [], intelligence: null },
      { id: 'text', name: 'Text fixture', observedAt: new Date().toISOString(), modalities: ['text'], endpoints: [], intelligence: null }], embeddingMetadata: null, configured: true, liveVerified: [] };
  const attempts = new Map<string, ModelAttempt>(), requests: unknown[] = [], released: string[] = [];
  const models = { state: () => state, attempt: async (id: string) => attempts.get(id), releaseSession: async (id: string) => { released.push(id); }, async invoke(raw: unknown): Promise<ModelAttempt> {
    requests.push(raw); const request = raw as { id: string; model: string; messages: ChatMessage[] };
    assert.equal(request.messages[0]!.role, 'system'); assert.match(request.messages[0]!.content as string, /external evidence/);
    const content = request.messages[1]!.content; assert.ok(Array.isArray(content));
    const image = content.find(part => part.type === 'image_url'); assert.equal(image?.image_url.url, `data:image/png;base64,${bytes.toString('base64')}`);
    const attempt: ModelAttempt = { id: request.id, model: request.model, startedAt: new Date().toISOString(), status: 'complete', text: 'Fixture image observation.', usage: { inputTokens: 35, outputTokens: 4, cost: 0.0001, accounting: 'observed' } };
    attempts.set(attempt.id, attempt); return attempt;
  } };
  return { inspector: new ImageInspector(persistence, directory, models), requests, released, state, record: record!, directory, persistence, bytes, async close() {
    await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada images '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

test('image inspection sends verified image bytes to the chosen enabled model and reuses a recorded result', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(f.inspector.available(), [{ model: 'vision', name: 'Vision fixture', charging: 'paid' }]);
    const args = { recordId: f.record.recordId, revisionId: f.record.revisionId, model: 'vision', question: 'What is visible?' }, id = randomUUID();
    const result = await f.inspector.inspect('fixture', id, args, new AbortController().signal, async () => true);
    assert.equal(result.outcome, 'succeeded'); assert.equal((result.value as { usage: { cost: number } }).usage.cost, 0.0001);
    assert.deepEqual(await f.inspector.inspect('fixture', id, args, new AbortController().signal, async () => true), result);
    assert.equal(f.requests.length, 1);
  } finally { await f.close(); }
});

test('unsupported, disabled, missing, and stopped image requests cannot dispatch inference', async () => {
  const f = await fixture();
  try {
    const args = { recordId: f.record.recordId, revisionId: f.record.revisionId, model: 'vision', question: 'Read the image.' };
    const run = (changes: Record<string, unknown>, authorize = async () => true) => f.inspector.inspect('fixture', randomUUID(), { ...args, ...changes }, new AbortController().signal, authorize);
    await assert.rejects(run({ model: 'text' }), /enabled image-capable/);
    await assert.rejects(run({ model: 'not-enabled' }), /enabled image-capable/);
    assert.deepEqual(f.inspector.available('text'), []);
    await assert.rejects(f.inspector.inspect('fixture', randomUUID(), args, new AbortController().signal, async () => true, 'text'), /free task cannot switch/);
    await assert.rejects(run({ revisionId: randomUUID() }), /unavailable/);
    assert.equal((await run({}, async () => false)).outcome, 'cancelled');
    f.state.configuration.routes = [];
    await assert.rejects(run({}), /enabled image-capable/); assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

test('routine image inspection inherits the task model without an explicit model choice', async () => {
  const f = await fixture();
  try {
    const available = f.inspector.available('vision');
    assert.equal(available[0]?.preferred, true);
    const result = await f.inspector.inspect('fixture', randomUUID(), { recordId: f.record.recordId, revisionId: f.record.revisionId, question: 'Is the image visible?' }, new AbortController().signal, async () => true, 'vision');
    assert.equal(result.outcome, 'succeeded');
    assert.equal((f.requests[0] as { model: string }).model, 'vision');
    assert.match((f.requests[0] as { sessionId: string }).sessionId, /^image-inspection-/);
    assert.notEqual((f.requests[0] as { sessionId: string }).sessionId, 'fixture', 'Nested vision must not replace the parent task native thread.');
    assert.deepEqual(f.released, [(f.requests[0] as { sessionId: string }).sessionId]);
  } finally { await f.close(); }
});

test('declaring text as an image does not bypass image format verification', async () => {
  const f = await fixture(Buffer.from('not a PNG'));
  try {
    await assert.rejects(f.inspector.inspect('fixture', randomUUID(), { recordId: f.record.recordId, revisionId: f.record.revisionId, model: 'vision', question: 'Read it.' }, new AbortController().signal, async () => true), /declared format/);
    assert.equal(f.requests.length, 0);
  } finally { await f.close(); }
});

test('an enabled subscription vision route can inspect images without enabling paid fallback', async () => {
  const f = await fixture();
  try {
    f.state.configuration.routes[0]!.charging = 'subscription';
    assert.equal(f.inspector.available('text')[0]?.model, 'vision');
    const result = await f.inspector.inspect('fixture', randomUUID(), { recordId: f.record.recordId, revisionId: f.record.revisionId, model: 'vision', question: 'Read it.' }, new AbortController().signal, async () => true, 'text');
    assert.equal(result.outcome, 'succeeded'); assert.equal(f.requests.length, 1);
  } finally { await f.close(); }
});

test('workspace image import retains original bytes and can be inspected without rewriting through a model', async () => {
  const f = await fixture(), tools = new LocalTools(f.directory);
  try {
    const workspace = tools.workspace('fixture'); await workspace.initialize();
    await writeFile(await workspace.path('photo.png'), f.bytes);
    await tools.prepare('fixture', 'import_image', { path: 'photo.png', purpose: 'Inspect this supplied image.' });
    const imported = await tools.importImage(f.persistence, 'fixture', { path: 'photo.png', purpose: 'Inspect this supplied image.' }, new AbortController().signal, async () => true);
    assert.equal(imported.outcome, 'succeeded'); assert.equal(f.requests.length, 0);
    const reference = imported.value as { recordId: string; revisionId: string };
    const repeated = await tools.importImage(f.persistence, 'fixture', { path: 'photo.png', purpose: 'Inspect this supplied image.' }, new AbortController().signal, async () => true);
    assert.deepEqual(repeated, imported, 'Repeating a retained file does not create duplicate asset interpretations');
    const record = await f.persistence.knowledge('inspect', reference.recordId, reference.revisionId);
    const source = await f.persistence.knowledge('inspect', record!.links[0]!.recordId);
    assert.equal(source?.origin, 'import');
    assert.equal((await f.inspector.inspect('fixture', randomUUID(), { ...reference, model: 'vision', question: 'Describe it.' }, new AbortController().signal, async () => true)).outcome, 'succeeded');
    await assert.rejects(tools.prepare('fixture', 'import_image', { path: '../outside.png', purpose: 'Escape.' }), /outside/);
  } finally { await tools.close(); await f.close(); }
});

test('generic assets retain exact PDF bytes without claiming OCR, and stop before evidence capture', async () => {
  const f = await fixture(), tools = new LocalTools(f.directory);
  try {
    const workspace = tools.workspace('fixture'); await workspace.initialize();
    const bytes = Buffer.from('%PDF-1.7\nSynthetic attachment fixture, not extracted text.');
    await writeFile(await workspace.path('paper.pdf'), bytes);
    const args = { path: 'paper.pdf', purpose: 'Original reference paper.' };
    await tools.prepare('fixture', 'import_asset', args);
    const imported = await tools.importAsset(f.persistence, 'fixture', args, new AbortController().signal, async () => true);
    const reference = imported.value as { hash: string; bytes: number; mediaType: string; interpretation: string };
    assert.equal(reference.mediaType, 'application/pdf'); assert.match(reference.interpretation, /not been extracted/);
    assert.deepEqual(await new KnowledgeAssets(f.directory, f.persistence).read(reference.hash, reference.bytes), bytes);
    assert.equal(f.requests.length, 0);
    let authorizations = 0;
    const stopped = await tools.importAsset(f.persistence, 'fixture', { ...args, purpose: 'Do not create this interpretation.' }, new AbortController().signal, async () => ++authorizations === 1);
    assert.equal(stopped.outcome, 'cancelled');
    const records = await f.persistence.knowledge('browse', 0, 40, 'Do not create this interpretation.');
    assert.equal(records.records.length, 0);
  } finally { await tools.close(); await f.close(); }
});
