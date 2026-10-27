import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, access, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { ReleaseRetention, releaseRetentionPolicy } from '../apps/server/src/self-change/release-retention.ts';
import { withReleaseLock } from '../apps/server/src/self-change/release-lock.ts';
import { restoreVersions } from '../apps/server/src/self-change/restore-versions.ts';
import { currentStorageSchema } from '../packages/protocol/src/storage-schema.ts';
import { createServer } from 'node:net';
import { ownershipName } from '../apps/server/src/self-change/engine-handoff.ts';
import { RuntimeReleases } from '../apps/server/src/self-change/releases.ts';
import { EngineState } from '../apps/server/src/self-change/engine-state.ts';
import type { RuntimeSwitch } from '../packages/protocol/src/self-change.ts';

const hash = (bytes: string) => createHash('sha256').update(bytes).digest('hex');
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'Ada release retention '));
  let now = Date.now();
  const save = async (path: string, value: unknown) => { await mkdir(join(root, path, '..'), { recursive: true }); await writeFile(join(root, path), JSON.stringify(value)); };
  const stage = async (folder: 'runtime-releases' | 'engine-releases') => {
    const id = randomUUID(), metadata = { schema: currentStorageSchema, build: { version: '0.16.13' } };
    const bytes = JSON.stringify({ version: 1, id, proposalId: randomUUID(), sourceCommit: 'a'.repeat(40), createdAt: new Date(now).toISOString(), metadata });
    await mkdir(join(root, folder, id), { recursive: true });
    await writeFile(join(root, folder, id, 'release.json'), bytes); await writeFile(join(root, folder, id, 'payload.bin'), 'retained code');
    return { id, hash: hash(bytes) };
  };
  const current = await stage('runtime-releases'), previous = await stage('runtime-releases'), obsolete = await stage('runtime-releases'), candidate = await stage('runtime-releases');
  const selection = { version: 1, current, previous, checkpointId: randomUUID(), adoptedAt: new Date(now).toISOString() };
  await save('runtime-releases/active.json', selection);
  const id = randomUUID(); await save(`runtime-releases/switches/${id}.json`, { id, mode: 'adopt', expected: obsolete, target: previous, createdAt: new Date(now).toISOString() });
  await save(`runtime-releases/switches/${id}.result.json`, { status: 'adopted' });
  const retention = new ReleaseRetention(root, () => now);
  return { root, stage, save, current, previous, obsolete, candidate, selection, retention, advance: () => { now += releaseRetentionPolicy.healthyMs + releaseRetentionPolicy.intervalMs; } };
}

test('healthy retention keeps current, one fallback and unpublished candidates, while retiring old payloads with sealed provenance', async () => {
  const f = await fixture();
  try {
    assert.equal((await f.retention.run()).skipped, true); f.advance();
    assert.equal((await f.retention.preview()).retired.length, 1); await access(join(f.root, 'runtime-releases', f.obsolete.id, 'payload.bin'));
    assert.deepEqual((await f.retention.run()).retired, [{ folder: 'runtime-releases', id: f.obsolete.id }]);
    for (const ref of [f.current, f.previous, f.candidate]) await access(join(f.root, 'runtime-releases', ref.id, 'payload.bin'));
    await assert.rejects(access(join(f.root, 'runtime-releases', f.obsolete.id, 'payload.bin')));
    assert.equal(hash(await readFile(join(f.root, 'runtime-releases', f.obsolete.id, 'release.json'), 'utf8')), f.obsolete.hash);
    const versions = await restoreVersions(f.root, 'runtime-releases', f.selection, [f.obsolete]); assert.equal(versions.length, 1); assert.equal(versions[0]!.reference!.id, f.previous.id);
    f.advance(); assert.deepEqual((await f.retention.run()).retired, []);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('pending admission and a held cross-process lock prevent retirement', async () => {
  const f = await fixture();
  try {
    const id = randomUUID(); await f.save(`runtime-releases/switches/${id}.json`, { id, target: f.obsolete, createdAt: new Date().toISOString() }); f.advance();
    assert.equal((await f.retention.run()).skipped, true); await access(join(f.root, 'runtime-releases', f.obsolete.id, 'payload.bin'));
    await f.save(`runtime-releases/switches/${id}.result.json`, { status: 'rejected' }); f.advance();
    await withReleaseLock(f.root, async () => { await assert.rejects(f.retention.run(), /being maintained/); });
    f.advance(); assert.equal((await f.retention.run()).retired.length, 1);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('engine recovery is compacted to its healthy pair, live desktop references survive and interrupted retirement resumes', async () => {
  const f = await fixture();
  try {
    const current = await f.stage('engine-releases'), previous = await f.stage('engine-releases'), old = await f.stage('engine-releases');
    const selection = { ...f.selection, current, previous };
    await f.save('engine-releases/active.json', selection);
    const backup = { ...selection, current: previous, previous: old }; await f.save('engine-releases/active.json.recovery', { value: backup, hash: hash(JSON.stringify(backup)) });
    const id = randomUUID(); await f.save(`engine-releases/handoffs/${id}/state.json`, { version: 1, phase: 'committed', checkpointId: selection.checkpointId, module: previous, request: { id, expected: old, target: previous, createdAt: new Date().toISOString() } });
    await f.save('engine-releases/desktop-status.json', { pid: process.pid, reference: old }); f.advance(); await f.retention.run();
    await access(join(f.root, 'engine-releases', old.id, 'payload.bin'));
    await f.save('engine-releases/desktop-status.json', { pid: process.pid, reference: current });
    await f.save(`engine-releases/${old.id}/retired.json`, { version: 1, reference: old }); f.advance();
    assert.ok((await f.retention.run()).retired.some(item => item.id === old.id));
    for (const ref of [current, previous]) await access(join(f.root, 'engine-releases', ref.id, 'payload.bin'));
    const recovered = JSON.parse(await readFile(join(f.root, 'engine-releases/active.json.recovery'), 'utf8')); assert.deepEqual(recovered.value, selection);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('linked release roots cannot direct retirement outside the managed home', async () => {
  const f = await fixture(), outside = await mkdtemp(join(tmpdir(), 'Ada unrelated code '));
  try {
    await writeFile(join(outside, 'owner-file'), 'keep');
    await rm(join(f.root, 'runtime-releases', f.obsolete.id), { recursive: true });
    await symlink(outside, join(f.root, 'runtime-releases', f.obsolete.id), 'junction'); f.advance();
    await assert.rejects(f.retention.run(), /Linked code-release payload/); assert.equal(await readFile(join(outside, 'owner-file'), 'utf8'), 'keep');
  } finally { await rm(f.root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
});

test('a candidate awaiting review protects its old evaluated base until its own operation settles', async () => {
  const f = await fixture();
  try {
    const path = join(f.root, 'runtime-releases', f.candidate.id, 'release.json');
    const manifest = JSON.parse(await readFile(path, 'utf8')); manifest.base = { runtime: f.obsolete, engine: null };
    const bytes = JSON.stringify(manifest); await writeFile(path, bytes); f.advance();
    assert.deepEqual((await f.retention.run()).retired, []);
    await access(join(f.root, 'runtime-releases', f.obsolete.id, 'payload.bin'));
    const id = randomUUID(); await f.save(`runtime-releases/switches/${id}.json`, { id, mode: 'adopt', expected: f.current, target: { id: f.candidate.id, hash: hash(bytes) }, createdAt: new Date().toISOString() });
    await f.save(`runtime-releases/switches/${id}.result.json`, { status: 'failed' }); f.advance();
    assert.equal((await f.retention.run()).retired.length, 2);
  } finally { await rm(f.root, { recursive: true, force: true }); }
});

test('an engine handoff and its live worker defer all payload retirement', async () => {
  const f = await fixture(), worker = createServer(socket => socket.destroy());
  try {
    const id = randomUUID(), target = await f.stage('engine-releases');
    const state = { version: 1, phase: 'prepared', checkpointId: randomUUID(), module: null, request: { id, expected: null, target, createdAt: new Date().toISOString() } };
    await f.save(`engine-releases/handoffs/${id}/state.json`, state); f.advance();
    assert.equal((await f.retention.run()).skipped, true);
    await f.save(`engine-releases/handoffs/${id}/state.json`, { ...state, phase: 'failed' });
    await new Promise<void>((accept, reject) => { worker.once('error', reject); void ownershipName(f.root, 'handoff').then(name => worker.listen(name, accept), reject); });
    f.advance(); assert.equal((await f.retention.run()).skipped, true);
    await access(join(f.root, 'runtime-releases', f.obsolete.id, 'payload.bin'));
  } finally { if (worker.listening) await new Promise<void>(done => worker.close(() => done())); await rm(f.root, { recursive: true, force: true }); }
});

test('both runtime and engine request validation wait for the retirement lock', async () => {
  const f = await fixture();
  try {
    const request: RuntimeSwitch = { id: 'invalid', taskId: null, mode: 'restore', expected: null, target: null, reason: 'Lock fixture', createdAt: new Date().toISOString() };
    let settled = 0; const pending: Promise<unknown>[] = [];
    await withReleaseLock(f.root, async () => {
      for (const owner of [new RuntimeReleases(f.root), new EngineState(f.root)]) pending.push(owner.request(request).then(() => { settled++; }, error => { settled++; return error; }));
      await new Promise(done => setTimeout(done, 60)); assert.equal(settled, 0);
    });
    const errors = await Promise.all(pending); assert.equal(settled, 2); assert.ok(errors.every(error => error instanceof Error && /Invalid/.test(error.message)));
  } finally { await rm(f.root, { recursive: true, force: true }); }
});
