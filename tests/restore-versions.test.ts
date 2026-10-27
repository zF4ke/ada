import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { restoreVersions } from '../apps/server/src/self-change/restore-versions.ts';
import { currentStorageSchema } from '../packages/protocol/src/storage-schema.ts';

test('restoration offers only retained running history, checks seals and distinguishes storage compatibility', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada restore versions '));
  try {
    const stage = async (version: string, schema = currentStorageSchema) => {
      const id = randomUUID(), path = join(directory, 'runtime-releases', id); await mkdir(path, { recursive: true });
      const bytes = JSON.stringify({ version: 1, id, createdAt: new Date().toISOString(), metadata: { schema, build: { version } } });
      await writeFile(join(path, 'release.json'), bytes);
      return { id, hash: createHash('sha256').update(bytes).digest('hex') };
    };
    const current = await stage('0.16.13'), previous = await stage('0.16.12'), older = await stage('0.16.11'), incompatible = await stage('0.10.0', currentStorageSchema - 2), unrun = await stage('0.16.14');
    const selection = { current, previous }, history = [older, incompatible, older];
    const versions = await restoreVersions(directory, 'runtime-releases', selection, history);
    assert.equal(versions.length, 3); assert.equal(versions[0]?.version, '0.16.12');
    assert.ok(versions.find(v => v.reference?.id === older.id)?.available);
    assert.equal(versions.find(v => v.reference?.id === incompatible.id)?.available, false);
    assert.ok(!versions.some(v => v.reference?.id === current.id || v.reference?.id === unrun.id));
    await writeFile(join(directory, 'runtime-releases', older.id, 'release.json'), '{}');
    assert.equal((await restoreVersions(directory, 'runtime-releases', selection, history)).find(v => v.reference?.id === older.id)?.available, false);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
