import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile, writeFile, readdir, cp, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { ConversationStore } from '../apps/server/src/store.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';
import { Checkpoints } from '../apps/server/src/checkpoints.ts';
import { startServer } from '../apps/server/src/http.ts';
import { defaultConfiguration } from '../apps/server/src/models/service.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada checkpoint café '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  return { directory, persistence, checkpoints: new Checkpoints(directory, persistence, 'test-runtime'),
    async close() {
      await persistence.close();
      assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada checkpoint café '));
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } };
}
test('checkpoint reopens the actual database, preserves sources and verifies retained assets', async () => {
  const f = await fixture();
  try {
    const source = await f.persistence.knowledge('capture', { id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Keep the original evidence.' } });
    const assets = new KnowledgeAssets(f.directory, f.persistence), bytes = Buffer.from('Retained attachment.');
    const asset = await assets.stage(bytes);
    await f.persistence.knowledge('commit', { id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'asset', ...asset, mediaType: 'text/plain', name: 'fixture.txt', purpose: 'Checkpoint fixture.' }, links: [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId }] }] });
    const point = await f.checkpoints.create();
    assert.deepEqual(point.assets, [asset]); assert.equal((await f.checkpoints.list())[0]?.checkpoint?.id, point.id);
    const path = join(f.directory, 'checkpoints', point.id);
    assert.deepEqual(await readFile(join(path, 'assets', asset.hash)), bytes);
    const restored = new ConversationStore(join(path, 'ada.sqlite'));
    try { assert.equal(restored.knowledge.inspect(source.recordId)?.revisionId, source.revisionId); }
    finally { restored.close(); }
    // Opening the snapshot as a writable runtime may change SQLite bytes. Verify a fresh point for tampering.
    const other = await f.checkpoints.create();
    await writeFile(join(f.directory, 'checkpoints', other.id, 'assets', asset.hash), 'Changed attachment.');
    await assert.rejects(f.checkpoints.verify(other.id), /asset content/);
    assert.ok((await f.checkpoints.list()).find(item => item.id === other.id)?.error);
  } finally { await f.close(); }
});
test('cancelled or failed checkpoint creation never publishes a partial point or removes the previous one', async () => {
  const f = await fixture();
  try {
    const point = await f.checkpoints.create(), controller = new AbortController(); controller.abort();
    assert.deepEqual(await f.checkpoints.create(undefined, point.id), point);
    await assert.rejects(f.checkpoints.create(controller.signal));
    const failing = new Checkpoints(f.directory, { knowledge: f.persistence.knowledge.bind(f.persistence), backup: async destination => {
      await writeFile(destination, 'Interrupted database copy'); throw new Error('Injected disk failure');
    } }, 'test-runtime');
    await assert.rejects(failing.create(), /Injected disk failure/);
    assert.deepEqual(await readdir(join(f.directory, 'checkpoints')), [point.id]);
    assert.equal((await f.checkpoints.verify(point.id)).id, point.id);
    await assert.rejects(f.checkpoints.verify('../ada.sqlite'), /identity/);
  } finally { await f.close(); }
});

test('checkpoint listings reuse verified unchanged files across reads and restart but restoration rechecks content', async () => {
  const f = await fixture();
  try {
    const point = await f.checkpoints.create();
    let checks = 0;
    const verify = f.checkpoints.verify.bind(f.checkpoints);
    f.checkpoints.verify = async (...args) => { checks++; return verify(...args); };
    await Promise.all([f.checkpoints.list(), f.checkpoints.list()]);
    const firstChecks = checks;
    assert.ok(firstChecks <= 1, 'Concurrent listings share verification.');
    await f.checkpoints.list();
    assert.equal(checks, firstChecks, 'Unchanged files should not be hashed again for a list.');
    const restarted = new Checkpoints(f.directory, f.persistence, 'test-runtime');
    restarted.verify = async (...args) => { checks++; return verify(...args); };
    assert.equal((await restarted.list())[0]?.checkpoint?.id, point.id);
    assert.equal(checks, firstChecks, 'A verified listing receipt survives restart.');
    const path = join(f.directory, 'checkpoints', point.id, 'ada.sqlite');
    const bytes = await readFile(path); bytes[bytes.length - 1] = bytes[bytes.length - 1]! ^ 1;
    await writeFile(path, bytes);
    assert.ok((await restarted.list())[0]?.error, 'Changed content invalidates the cached listing.');
    await assert.rejects(restarted.verify(point.id), /database content/);
  } finally { await f.close(); }
});

test('retention keeps one automatic point and every pinned point', async () => {
  const f = await fixture();
  try {
    const pinned = await f.checkpoints.create(); await f.checkpoints.pin(pinned.id, true);
    const removed = await f.checkpoints.create();
    await f.checkpoints.create();
    const remaining = [await f.checkpoints.create()];
    const points = await f.checkpoints.list();
    assert.equal(points.length, 2); assert.equal(points.find(point => point.id === pinned.id)?.pinned, true);
    assert.ok(!points.some(point => point.id === removed.id));
    for (const point of remaining) assert.ok(points.some(item => item.id === point.id && item.checkpoint));
    await f.checkpoints.pin(pinned.id, false); await f.checkpoints.create();
    assert.equal((await f.checkpoints.list()).length, 1);
    assert.ok(!(await f.checkpoints.list()).some(point => point.id === pinned.id));
  } finally { await f.close(); }
});

test('checkpoint creation prunes old copies before backup and preserves current rollback references', async () => {
  const f = await fixture();
  try {
    const first = await f.checkpoints.create(), second = await f.checkpoints.create();
    await cp(join(f.directory, 'checkpoints', second.id), join(f.directory, 'checkpoints', first.id), { recursive: true });
    const oldManifest = JSON.parse(await readFile(join(f.directory, 'checkpoints', first.id, 'manifest.json'), 'utf8'));
    await writeFile(join(f.directory, 'checkpoints', first.id, 'manifest.json'), JSON.stringify({ ...oldManifest, id: first.id, createdAt: first.createdAt }));
    await mkdir(join(f.directory, 'runtime-releases'));
    const selection = join(f.directory, 'runtime-releases', 'active.json');
    await writeFile(selection, JSON.stringify({ checkpointId: second.id, provisional: true }));
    const checking = new Checkpoints(f.directory, { knowledge: f.persistence.knowledge.bind(f.persistence), backup: async destination => {
      assert.ok(!(await readdir(join(f.directory, 'checkpoints'))).includes(first.id), 'Prune before allocating the next full database copy');
      assert.ok((await readdir(join(f.directory, 'checkpoints'))).includes(second.id), 'Retain the last fallback until replacement is verified');
      await f.persistence.backup(destination);
    } }, 'test-runtime');
    const replacement = await checking.create();
    await f.checkpoints.remove(first.id); // A manually removed old copy is already gone.
    await f.checkpoints.verify(second.id);
    assert.equal((await f.checkpoints.verify(replacement.id)).id, replacement.id, 'Fresh runtime checkpoint survives publication before adoption');
    assert.equal((await f.checkpoints.verify(second.id)).id, second.id);
    await writeFile(selection, JSON.stringify({ checkpointId: replacement.id, provisional: true }));
    await f.checkpoints.retain();
    assert.deepEqual((await f.checkpoints.list()).map(point => point.id), [replacement.id], 'Settled selection retention needs only the current rollback point');
  } finally { await f.close(); }
});

test('checkpoint disk preflight fails before copying and retains the previous usable point', async () => {
  const f = await fixture();
  try {
    const first = await f.checkpoints.create(); let copies = 0;
    const limited = new Checkpoints(f.directory, { knowledge: f.persistence.knowledge.bind(f.persistence), backup: async () => { copies++; } }, 'test-runtime',
      { maximumUnpinned: 2, maximumUnpinnedBytes: 2 * 1024 ** 3, minimumFreeBytes: Number.MAX_SAFE_INTEGER });
    await assert.rejects(limited.create(), /disk space/i);
    assert.equal(copies, 0);
    assert.equal((await f.checkpoints.verify(first.id)).id, first.id);
    assert.deepEqual(await readdir(join(f.directory, 'checkpoints')), [first.id]);
  } finally { await f.close(); }
});

test('authenticated checkpoint requests are retry-stable and expose verified pin state', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada checkpoint café '));
  const server = await startServer(directory);
  try {
    const base = `http://127.0.0.1:${server.connection.port}/v1/checkpoints`;
    assert.equal((await fetch(base)).status, 401);
    const headers = { Authorization: `Bearer ${server.connection.token}`, 'Content-Type': 'application/json' };
    assert.equal((await fetch(`http://127.0.0.1:${server.connection.port}/v1/models/configuration`, { method: 'POST', headers, body: JSON.stringify(defaultConfiguration()) })).status, 200);
    const id = randomUUID(), create = () => fetch(base, { method: 'POST', headers, body: JSON.stringify({ id }) });
    const first = await create(); assert.equal(first.status, 200); const checkpoint = await first.json() as { build: { sourceHash: string; commit: string; node: string } };
    assert.match(checkpoint.build.sourceHash, /^[a-f0-9]{64}$/);
    assert.match(checkpoint.build.commit, /^[a-f0-9]{40}$/);
    assert.equal(checkpoint.build.node, process.version);
    assert.deepEqual(await (await create()).json(), checkpoint);
    const pin = await fetch(`${base}/pin`, { method: 'POST', headers, body: JSON.stringify({ id, pinned: true }) });
    assert.equal(pin.status, 200);
    const points = await (await fetch(base, { headers })).json() as { id: string; pinned: boolean }[];
    assert.equal(points.length, 1); assert.equal(points[0]?.pinned, true);
    const previewResponse = await fetch(`${base}/models-preview`, { method: 'POST', headers, body: JSON.stringify({ checkpointId: id }) });
    assert.equal(previewResponse.status, 200);
    const preview = await previewResponse.json() as { configuration: unknown; expected: string };
    assert.deepEqual(preview.configuration, defaultConfiguration());
    assert.equal((await fetch(`${base}/models-restore`, { method: 'POST', headers, body: JSON.stringify({ checkpointId: id, expected: '0'.repeat(64) }) })).status, 400);
    const settings = await fetch(`${base}/models-restore`, { method: 'POST', headers, body: JSON.stringify({ checkpointId: id, expected: preview.expected }) });
    assert.equal(settings.status, 200);
    assert.deepEqual((await settings.json() as { configuration: unknown }).configuration, defaultConfiguration());
    assert.equal((await fetch(base, { method: 'POST', headers, body: JSON.stringify({ id: '../outside' }) })).status, 400);
  } finally {
    await server.close();
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada checkpoint café '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
