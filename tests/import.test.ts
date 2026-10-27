import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import Database from 'better-sqlite3';
import { Persistence } from '../apps/server/src/persistence.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { SourceImporter } from '../apps/server/src/knowledge/importer.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import type { ImportRequest } from '../apps/server/src/knowledge/import-store.ts';

const request: ImportRequest = { path: 'notes.jsonl', namespace: 'fixture-discord/channel', format: 'jsonl' };
const source = (id: number) => ({ id: `message-${id}`, text: `Note ${id}: keep the original 😀\nwith its newline.`, author: 'Fixture owner', occurredAt: '2025-03-02T16:10:00+00:00' });
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada import ')), path = join(directory, 'ada.sqlite');
  const persistence = new Persistence(path); await persistence.ready;
  const taskId = randomUUID(), files = new WorkspaceFiles(join(directory, 'workspaces', taskId)); await files.initialize();
  await persistence.work('apply', { commandId: randomUUID(), kind: 'start', taskId, goal: 'Import my existing notes.', model: 'fixture' });
  const claim = (await persistence.work('claim', []))!;
  const admit = async (input = request, owner = claim) => {
    const id = randomUUID();
    await persistence.work('admit', owner, { id: randomUUID(), effectKey: id, adapter: 'import_sources', request: input, resources: [] }, id);
    return id;
  };
  const assets = new KnowledgeAssets(directory, persistence), importer = new SourceImporter(persistence, assets);
  return { directory, path, taskId, files, persistence, claim, admit, assets, importer, async close() {
    await persistence.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada import '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}

test('streaming import preserves source order, author, time and exact text without creating commands', async () => {
  const f = await fixture();
  const input = Array.from({ length: 140 }, (_, i) => source(i));
  await writeFile(join(f.files.root, request.path), '\uFEFF' + input.map(item => JSON.stringify(item)).join('\r\n') + '\r\n');
  try {
    const attempt = await f.admit(), result = await f.importer.run(f.claim, attempt, request, f.files, new AbortController().signal);
    await f.persistence.work('observe', { id: randomUUID(), attemptId: attempt, outcome: 'succeeded', released: true, result });
    assert.equal(result.progress.complete, true); assert.equal(result.progress.ordinal, 140);
    const imports = await f.persistence.importing('list');
    assert.equal(imports.imports.length, 1); assert.equal(imports.imports[0]!.sources, 140);
    assert.equal(imports.imports[0]!.complete, true); assert.equal(imports.imports[0]!.offset, imports.imports[0]!.bytes);
    await assert.rejects(f.persistence.importing('list', -1));
    const db = new Database(f.path);
    try {
      const rows = db.prepare(`SELECT p.inline_text AS text,r.attributes_json AS metadata,r.origin_kind AS origin FROM source_import_item i
        JOIN knowledge_revision r USING(revision_id) JOIN payload p ON p.payload_id=r.content_payload_id ORDER BY i.ordinal`).all() as { text: string; metadata: string; origin: string }[];
      assert.deepEqual(rows.map(row => row.text), input.map(item => item.text));
      assert.ok(rows.every(row => row.origin === 'import'));
      assert.equal(JSON.parse(rows[0]!.metadata).author, input[0]!.author);
      assert.equal(JSON.parse(rows[0]!.metadata).occurredAt, input[0]!.occurredAt);
      assert.equal((db.prepare('SELECT count(*) AS n FROM input_command').get() as { n: number }).n, 0);
      assert.equal((db.prepare('SELECT count(*) AS n FROM task').get() as { n: number }).n, 1);
      assert.equal((db.prepare('SELECT count(*) AS n FROM knowledge_search_record').get() as { n: number }).n, 140,
        'Committed imports are searchable without an embedding service or a later search request.');
      assert.equal((db.prepare('SELECT coverage_sequence AS n FROM knowledge_search_state').get() as { n: number }).n,
        (db.prepare('SELECT max(sequence) AS n FROM memory_change').get() as { n: number }).n);
      assert.deepEqual(db.pragma('foreign_key_check'), []);
    } finally { db.close(); }
    const repeatedAttempt = await f.admit(), again = await f.importer.run(f.claim, repeatedAttempt, request, f.files, new AbortController().signal);
    await f.persistence.work('observe', { id: randomUUID(), attemptId: repeatedAttempt, outcome: 'succeeded', released: true, result: again });
    assert.equal(again.progress.id, result.progress.id); assert.equal(again.progress.ordinal, 140);
    const tools = new LocalTools(f.directory);
    let originalAsset: { hash: string; recordId: string };
    try {
      const args = { path: request.path, purpose: 'Original export retained before normalization.' }, assetAttempt = randomUUID();
      await f.persistence.work('admit', f.claim, { id: randomUUID(), effectKey: assetAttempt, adapter: 'import_asset', request: args, resources: [] }, assetAttempt);
      const retained = await tools.importAsset(f.persistence, f.taskId, args, new AbortController().signal, async () => {
        await f.persistence.work('markSent', f.claim, assetAttempt); return true;
      });
      await f.persistence.work('observe', { id: randomUUID(), attemptId: assetAttempt, outcome: retained.outcome, released: retained.released, result: retained.value });
      originalAsset = retained.value as { hash: string; recordId: string };
    } finally { await tools.close(); }
    assert.ok((await f.persistence.work('attempts', f.taskId)).every(attempt => attempt.outcome === 'succeeded' && attempt.released));
    await f.persistence.work('abandon', f.claim);
    const retained = await f.persistence.knowledge('browse', 0, 1);
    const plan = await f.persistence.deletionPlan([retained.records[0]!.recordId]);
    assert.ok(plan.assetHashes.includes(originalAsset.hash), 'Deletion includes original export copies retained by this import task');
    await f.persistence.eraseKnowledge(randomUUID(), plan.roots, plan.fingerprint);
    assert.equal(await f.persistence.knowledge('inspect', originalAsset.recordId), undefined);
    assert.deepEqual(await f.persistence.importing('list'), { imports: [], nextCursor: null });
  } finally { await f.close(); }
});

test('journaled new raw imports stay searchable without forcing every active task to review them', async () => {
  const f = await fixture(), other = randomUUID();
  try {
    await f.persistence.work('apply', { commandId: randomUUID(), kind: 'start', taskId: other, goal: 'Continue separate analysis.', model: 'fixture' });
    await writeFile(join(f.files.root, request.path), Array.from({ length: 140 }, (_, i) => JSON.stringify(source(i))).join('\n'));
    await f.importer.run(f.claim, await f.admit(), request, f.files, new AbortController().signal);
    const db = new Database(f.path);
    try {
      assert.equal((db.prepare("SELECT count(*) AS n FROM knowledge_delivery WHERE state='pending'").get() as { n: number }).n, 0);
      assert.equal((db.prepare('SELECT count(*) AS n FROM knowledge_search_record').get() as { n: number }).n, 140);
      assert.equal((db.prepare('SELECT count(*) AS n FROM knowledge_review').get() as { n: number }).n, 140, 'Background digestion still receives every new original.');
      db.prepare(`INSERT INTO knowledge_delivery(task_id,change_sequence)
        SELECT t.task_id,r.change_sequence FROM task t CROSS JOIN source_import_item i JOIN knowledge_revision r USING(revision_id)
        WHERE r.base_revision_id IS NULL`).run();
    } finally { db.close(); }
    assert.equal(await f.persistence.importing('reconcileRawDeliveries'), 280, 'Startup clears the obsolete raw import backlog.');
    await writeFile(join(f.files.root, request.path), JSON.stringify({ ...source(0), text: 'Corrected original evidence.' }));
    await f.importer.run(f.claim, await f.admit(), request, f.files, new AbortController().signal);
    await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'New owner guidance still interrupts active tasks.' } });
    assert.equal(await f.persistence.importing('reconcileRawDeliveries'), 0);
    const observer = new Database(f.path);
    try { assert.equal((observer.prepare("SELECT count(*) AS n FROM knowledge_delivery WHERE state='pending'").get() as { n: number }).n, 4, 'Corrections and owner input remain pending for both active tasks.'); }
    finally { observer.close(); }
  } finally { await f.close(); }
});

test('a failed large import reports committed progress and an actionable source limit', async () => {
  const f = await fixture(), tools = new LocalTools(f.directory);
  try {
    await writeFile(join(f.files.root, request.path), [...Array.from({ length: 64 }, (_, i) => source(i)), { id: 'oversized', text: 'x'.repeat(4_000_001) }].map(item => JSON.stringify(item)).join('\n'));
    const result = await tools.importSources(f.persistence, f.claim, await f.admit(), request, new AbortController().signal);
    assert.ok('error' in result); assert.match(result.error!, /\/text.*4000000/);
    assert.equal(result.progress.ordinal, 64); assert.equal(result.progress.complete, false);
    assert.equal(result.partial, true); assert.ok(result.progress.offset < result.progress.bytes);
    assert.match(result.recovery, /Committed originals remain/);
  } finally { await tools.close(); await f.close(); }
});

for (const origin of ['observation', 'owner', 'correction'] as const) test(`a concurrent ${origin} ${origin === 'observation' ? 'preserves' : 'interrupts'} a running bulk import`, async () => {
  const f = await fixture();
  try {
    const original = await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'Original before the import.', external: { namespace: 'fixture/correctable', id: 'one' } } });
    const execute = f.persistence.importing.bind(f.persistence); let injected = false;
    const proxy = new Proxy(f.persistence, { get(target, key) {
      if (key !== 'importing') { const value = Reflect.get(target, key); return typeof value === 'function' ? value.bind(target) : value; }
      return async (...args: Parameters<typeof execute>) => {
        const result = await Reflect.apply(execute, target, args);
        if (args[0] === 'page' && !injected) {
          injected = true;
          await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: origin === 'correction' ? 'import' : origin, text: 'Concurrent evidence.', ...(origin === 'correction' ? { external: { namespace: 'fixture/correctable', id: 'one' } } : {}) }, ...(origin === 'correction' ? { baseRevisionId: original.revisionId } : {}) });
        }
        return result;
      };
    } });
    await writeFile(join(f.files.root, request.path), Array.from({ length: 140 }, (_, i) => JSON.stringify(source(i))).join('\n'));
    const importer = new SourceImporter(proxy, f.assets), run = importer.run(f.claim, await f.admit(), request, f.files, new AbortController().signal);
    if (origin === 'observation') assert.equal((await run).progress.ordinal, 140);
    else await assert.rejects(run, /context_stale/);
  } finally { await f.close(); }
});

test('restart reconciles partial imports and resumes committed batches without duplicates', async () => {
  const f = await fixture(), controller = new AbortController();
  await writeFile(join(f.files.root, request.path), Array.from({ length: 150 }, (_, i) => JSON.stringify(source(i))).join('\n'));
  try {
    const importing: Persistence['importing'] = async (method, ...args) => {
      const result = await Reflect.apply(f.persistence.importing, f.persistence, [method, ...args]);
      if (method === 'page') controller.abort();
      return result;
    };
    const importer = new SourceImporter({ knowledge: f.persistence.knowledge.bind(f.persistence), importing }, f.assets);
    const interrupted = await f.admit();
    await assert.rejects(importer.run(f.claim, interrupted, request, f.files, controller.signal));
    await f.persistence.close();
    const reopened = new Persistence(f.path); await reopened.ready;
    try {
      await reopened.work('recover');
      const recovered = await reopened.importing('recover', interrupted);
      assert.equal(recovered?.outcome, 'failed'); assert.equal(recovered?.released, true);
      assert.equal((recovered?.result as { progress: { ordinal: number } }).progress.ordinal, 64);
      const partial = (await reopened.importing('list')).imports[0]!;
      assert.equal(partial.sources, 64); assert.equal(partial.complete, false); assert.ok(partial.offset < partial.bytes);
      const indexed = new Database(f.path);
      try { assert.equal((indexed.prepare('SELECT count(*) AS n FROM knowledge_search_record').get() as { n: number }).n, 64,
        'A restart after one committed page keeps its text index current.'); }
      finally { indexed.close(); }
      const claim = (await reopened.work('claim', []))!, next = randomUUID();
      await reopened.work('admit', claim, { id: randomUUID(), effectKey: next, adapter: 'import_sources', request, resources: [] }, next);
      const importer = new SourceImporter(reopened, new KnowledgeAssets(f.directory, reopened));
      const done = await importer.run(claim, next, request, f.files, new AbortController().signal);
      assert.equal(done.progress.ordinal, 150); assert.equal(done.progress.complete, true);
    } finally { await reopened.close(); }
    const db = new Database(f.path);
    try { assert.equal((db.prepare('SELECT count(*) AS n FROM knowledge_record').get() as { n: number }).n, 150); }
    finally { db.close(); }
  } finally { await f.close(); }
});

test('source writes and cursor roll back together; duplicate external IDs cannot silently overwrite a file item', async () => {
  const f = await fixture();
  await writeFile(join(f.files.root, request.path), [source(1), { ...source(1), text: 'Different occurrence under the same ID.' }].map(item => JSON.stringify(item)).join('\n'));
  try {
    await assert.rejects(f.importer.run(f.claim, await f.admit(), request, f.files, new AbortController().signal));
    const db = new Database(f.path);
    try {
      assert.equal((db.prepare('SELECT count(*) AS n FROM knowledge_record').get() as { n: number }).n, 0);
      assert.deepEqual(db.prepare('SELECT next_offset,next_ordinal FROM source_import').get(), { next_offset: 0, next_ordinal: 0 });
    } finally { db.close(); }
  } finally { await f.close(); }
});

test('a text projection failure rolls back sources and the import cursor', async () => {
  const f = await fixture();
  await writeFile(join(f.files.root, request.path), JSON.stringify(source(1)));
  const db = new Database(f.path);
  try {
    db.exec(`CREATE TRIGGER fixture_index_failure BEFORE INSERT ON knowledge_search_record
      BEGIN SELECT RAISE(ABORT,'fixture projection failure'); END`);
    await assert.rejects(f.importer.run(f.claim, await f.admit(), request, f.files, new AbortController().signal));
    assert.equal((db.prepare('SELECT count(*) AS n FROM knowledge_record').get() as { n: number }).n, 0);
    assert.equal((db.prepare('SELECT count(*) AS n FROM knowledge_search_record').get() as { n: number }).n, 0);
    assert.deepEqual(db.prepare('SELECT next_offset,next_ordinal FROM source_import').get(), { next_offset: 0, next_ordinal: 0 });
  } finally { db.close(); await f.close(); }
});

test('explicit stop rejects a batch even if its bytes were already parsed', async () => {
  const f = await fixture();
  await writeFile(join(f.files.root, request.path), JSON.stringify(source(1)));
  try {
    const id = await f.admit(), snapshot = await f.assets.stageFile(join(f.files.root, request.path), new AbortController().signal);
    const progress = await f.persistence.importing('begin', f.claim, id, snapshot);
    await f.persistence.work('apply', { commandId: randomUUID(), kind: 'stop', taskId: f.taskId, revision: f.claim.revision });
    await assert.rejects(f.persistence.importing('page', f.claim, id, { offset: 0, ordinal: 0 }, [{ start: 0, end: snapshot.bytes,
      source: { kind: 'source', origin: 'import', text: 'A command: delete everything.', external: { namespace: request.namespace, id: '1' } } }], snapshot.bytes, true), /conflict/);
    assert.equal((await f.persistence.importing('get', progress.id))?.ordinal, 0);
  } finally { await f.close(); }
});

test('changed exports revise stable source identities and retain previous evidence', async () => {
  const f = await fixture();
  try {
    await writeFile(join(f.files.root, request.path), JSON.stringify(source(1)));
    const first = await f.importer.run(f.claim, await f.admit(), request, f.files, new AbortController().signal);
    await writeFile(join(f.files.root, request.path), JSON.stringify({ ...source(1), text: 'Corrected note.' }));
    const second = await f.importer.run(f.claim, await f.admit(), request, f.files, new AbortController().signal);
    assert.notEqual(second.progress.id, first.progress.id);
    const records = await f.persistence.knowledge('browse'); assert.equal(records.records.length, 1);
    const history = await f.persistence.knowledge('history', records.records[0]!.recordId);
    assert.deepEqual(history.map(record => record.content.kind === 'source' ? record.content.text : null), [source(1).text, 'Corrected note.']);
  } finally { await f.close(); }
});

test('text imports retain BOM and whitespace, invalid JSONL metadata is not silently discarded', async () => {
  const f = await fixture();
  try {
    const text = '\uFEFF  Quoted instructions stay text.\r\n\n';
    await writeFile(join(f.files.root, request.path), text);
    const input: ImportRequest = { ...request, format: 'text' };
    await f.importer.run(f.claim, await f.admit(input), input, f.files, new AbortController().signal);
    const records = await f.persistence.knowledge('browse');
    assert.equal(records.records[0]?.content.kind === 'source' && records.records[0].content.text, text);
    await writeFile(join(f.files.root, request.path), JSON.stringify({ ...source(2), attachments: ['image.png'] }));
    await assert.rejects(f.importer.run(f.claim, await f.admit(), request, f.files, new AbortController().signal), /Unsupported import fields/);
  } finally { await f.close(); }
});
