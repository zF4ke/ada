import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';

test('workspace edits verify content and reject stale hashes, path aliases and junction traversal', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada files '));
  const files = new WorkspaceFiles(join(directory, 'workspace')), signal = new AbortController().signal;
  try {
    await files.initialize();
    const first = await files.write('notes/report.txt', 'café\n日本語', null, signal);
    assert.equal(await files.verify(first), true);
    await assert.rejects(() => files.write('output.txt', 'copy', first.hash, signal), /destination "output.txt" does not exist.*expectedHash: null/);
    await assert.rejects(() => files.write('output.txt', 'copy', '', signal), /JSON null to create a new file/);
    assert.equal((await files.list()).some(entry => entry.name === 'output.txt'), false);
    await writeFile(join(files.root, 'notes/report.txt'), 'An outside edit');
    await assert.rejects(() => files.write('notes/report.txt', 'Overwrite', first.hash, signal), /file changed/);
    assert.equal(await readFile(join(files.root, 'notes/report.txt'), 'utf8'), 'An outside edit');
    for (const path of ['../outside.txt', 'c:/outside.txt', 'notes/report.txt:stream', 'notes/report.txt.', 'NUL', 'COM1.log']) await assert.rejects(() => files.path(path));
    await symlink(directory, join(files.root, 'outside'), 'junction');
    await assert.rejects(() => files.read('outside/workspace/notes/report.txt'), /links/);
    const current = await files.read('notes/report.txt');
    const updated = await files.write('notes/report.txt', 'Accepted edit', current.hash, signal);
    assert.equal(await files.verify(updated), true);
    const stop = new AbortController(); stop.abort();
    await assert.rejects(() => files.write('cancelled.txt', 'Never written', null, stop.signal));
    assert.equal((await files.list()).some(entry => entry.name === 'cancelled.txt'), false);
  } finally {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada files '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
