import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';

test('large binary handoff streams verified bytes, recovers identical publication and rejects changed data or Stop', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada binary transfer '));
  const source = new WorkspaceFiles(join(directory, randomUUID())), recipient = new WorkspaceFiles(join(directory, randomUUID()));
  await source.initialize(); await recipient.initialize();
  const signal = new AbortController().signal;
  try {
    const chunks = async function* () { for (let i = 0; i < 100; i++) yield Buffer.alloc(1024 * 1024, i); };
    const reference = await source.createStream('large.bin', chunks(), signal);
    assert.equal(reference.bytes, 100 * 1024 * 1024);
    assert.deepEqual(await source.inspect(reference.path, signal), reference);
    const copied = await recipient.copyVerified(source, reference, 'delivery/result.bin', signal, async () => true);
    assert.deepEqual(copied, { ...reference, path: 'delivery/result.bin' }); await recipient.verifyLarge(copied, signal);
    assert.deepEqual(await recipient.copyVerified(source, reference, copied.path, signal, async () => true), copied);
    await writeFile(await source.path('small.bin'), Buffer.from([1, 0, 3]));
    const small = await source.inspect('small.bin'); await writeFile(await source.path('small.bin'), Buffer.from([4, 0, 6]));
    await assert.rejects(recipient.copyVerified(source, small, 'changed.bin', signal, async () => true), /changed/);
    await assert.rejects(access(await recipient.path('changed.bin')));
    await assert.rejects(recipient.copyVerified(source, reference, 'stopped.bin', signal, async () => false), /changed/);
    await assert.rejects(access(await recipient.path('stopped.bin')));
    await writeFile(await recipient.path('existing.bin'), 'Keep my file');
    await assert.rejects(recipient.copyVerified(source, reference, 'existing.bin', signal, async () => true), /changed/);
    assert.equal(await readFile(await recipient.path('existing.bin'), 'utf8'), 'Keep my file');
    await assert.rejects(recipient.copyVerified(source, reference, '../escape.bin', signal, async () => true), /outside/);
    const aborted = new AbortController(); aborted.abort();
    await assert.rejects(recipient.copyVerified(source, reference, 'cancelled.bin', aborted.signal, async () => true));
    await assert.rejects(access(await recipient.path('cancelled.bin')));
    console.log(JSON.stringify({ binaryArtifactBytes: reference.bytes, hash: reference.hash }));
  } finally { await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
});
