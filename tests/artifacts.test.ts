import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Persistence } from '../apps/server/src/persistence.ts';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import { deliveredArtifact } from '../apps/server/src/work/artifacts.ts';

test('artifact views expose only unchanged delivered bytes and never execute HTML', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada artifacts ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  try {
    const taskId = randomUUID(), files = new WorkspaceFiles(join(directory, 'workspaces', taskId)); await files.initialize();
    const text = '<script>throw new Error("Do not execute")</script> Café 日本語';
    const reference = await files.write('report.html', text, null, new AbortController().signal);
    await persistence.work('apply', { kind: 'start', commandId: randomUUID(), taskId, goal: 'Deliver a report.', model: 'fixture' });
    const claim = (await persistence.work('claim'))!;
    await assert.rejects(deliveredArtifact(persistence, directory, taskId, reference.path), /no longer a delivered/);
    await persistence.work('advance', claim, 'completed', { result: { files: [reference], summary: 'Written.' } }, null);
    const result = await deliveredArtifact(persistence, directory, taskId, reference.path);
    assert.deepEqual(result.files, [reference], 'Related links receive only the recorded delivered-file list.');
    assert.equal(result.mediaType, 'text/plain'); assert.equal(Buffer.from(result.base64, 'base64').toString('utf8'), text);
    await files.write('private.txt', 'Not delivered.', null, new AbortController().signal);
    await assert.rejects(deliveredArtifact(persistence, directory, taskId, 'private.txt'), /no longer a delivered/);
    await assert.rejects(deliveredArtifact(persistence, directory, taskId, '../outside.txt'), /no longer a delivered/);
    await assert.rejects(deliveredArtifact(persistence, directory, randomUUID(), reference.path), /no longer a delivered/);
    await files.write(reference.path, 'Changed later.', reference.hash, new AbortController().signal);
    await assert.rejects(deliveredArtifact(persistence, directory, taskId, reference.path), /file changed/);
  } finally {
    await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada artifacts '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
