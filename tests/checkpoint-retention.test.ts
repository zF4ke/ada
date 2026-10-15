import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { checkpointDatabaseBytes, checkpointRemovalCandidates, protectedCheckpoints } from '../apps/server/src/checkpoint-retention.ts';
import Database from 'better-sqlite3';

test('capacity preflight estimates compacted live pages rather than the allocated database size', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada checkpoint page inventory ')), path = join(root, 'ada.sqlite');
  try {
    const db = new Database(path);
    db.exec('CREATE TABLE retained(value TEXT); CREATE TABLE waste(value BLOB); INSERT INTO retained VALUES(\'keep\'); INSERT INTO waste VALUES(zeroblob(8000000)); DROP TABLE waste');
    db.close();
    assert.ok((await stat(path)).size > 8_000_000);
    assert.ok(checkpointDatabaseBytes(path) < 100_000);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('byte budget removes older automatic points but keeps a fallback, pins and active rollback', () => {
  const points = [
    { id: 'new', createdAt: '2026-10-16T02:00Z', bytes: 80, pinned: false },
    { id: 'old', createdAt: '2026-10-16T01:00Z', bytes: 80, pinned: false },
    { id: 'rollback', createdAt: '2026-10-16T00:00Z', bytes: 200, pinned: false },
    { id: 'pin', createdAt: '2026-10-15T00:00Z', bytes: 200, pinned: true },
  ];
  const policy = { maximumUnpinned: 2, maximumUnpinnedBytes: 100, minimumFreeBytes: 0 };
  assert.deepEqual(checkpointRemovalCandidates(points, new Set(['rollback']), policy), ['old']);
  assert.deepEqual(checkpointRemovalCandidates(points.slice(0, 2), new Set(), { ...policy, maximumUnpinnedBytes: 1000 }, true), ['old']);
  assert.deepEqual(checkpointRemovalCandidates(points.slice(0, 1), new Set(), { ...policy, maximumUnpinnedBytes: 1 }), []);
});

test('current runtime, recovery state and unfinished handoffs protect checkpoint identities even if old copies were manually removed', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada checkpoint retention '));
  try {
    const active = randomUUID(), recovery = randomUUID(), pending = randomUUID(), settled = randomUUID(), recoveredHandoff = randomUUID();
    await mkdir(join(root, 'runtime-releases')); await mkdir(join(root, 'engine-releases', 'handoffs', pending), { recursive: true });
    await mkdir(join(root, 'engine-releases', 'handoffs', settled));
    await mkdir(join(root, 'engine-releases', 'handoffs', recoveredHandoff));
    await writeFile(join(root, 'runtime-releases', 'active.json'), JSON.stringify({ checkpointId: active }));
    await writeFile(join(root, 'runtime-releases', 'active.json.recovery'), JSON.stringify({ value: { checkpointId: recovery } }));
    await writeFile(join(root, 'engine-releases', 'handoffs', pending, 'state.json'), JSON.stringify({ checkpointId: pending, phase: 'restoring' }));
    await writeFile(join(root, 'engine-releases', 'handoffs', settled, 'state.json'), JSON.stringify({ checkpointId: settled, phase: 'committed' }));
    await writeFile(join(root, 'engine-releases', 'handoffs', recoveredHandoff, 'state.json.recovery'), JSON.stringify({ value: { checkpointId: recoveredHandoff, phase: 'restoring' } }));
    assert.deepEqual(await protectedCheckpoints(root), new Set([active, recovery, pending, recoveredHandoff]));
  } finally { await rm(root, { recursive: true, force: true }); }
});
