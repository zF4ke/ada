import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';

test('native edits preserve untouched bytes, reject ambiguous anchors and stale observations', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada native edit '));
  const files = new WorkspaceFiles(directory), signal = new AbortController().signal;
  try {
    await writeFile(join(directory, 'code.ts'), 'const first = 1;\r\nconst second = 2;\r\n');
    const original = await files.read('code.ts');
    const updated = await files.edit('code.ts', 'const second = 2;', 'const second = 3;', signal, original.hash);
    assert.equal(await readFile(join(directory, 'code.ts'), 'utf8'), 'const first = 1;\r\nconst second = 3;\r\n');
    assert.equal(await files.verify(updated), true);
    await assert.rejects(() => files.edit('code.ts', 'const', 'let', signal), /matches more than once/);
    await assert.rejects(() => files.edit('code.ts', 'guessed text', 'other', signal), /not found/);
    await assert.rejects(() => files.edit('code.ts', '', 'other', signal), /nonempty/);
    await assert.rejects(() => files.edit('code.ts', 'const first = 1;', 'changed', signal, original.hash), /file changed/);
    assert.equal((await files.read('code.ts')).hash, updated.hash);
    const cancelled = new AbortController(); cancelled.abort();
    await assert.rejects(() => files.edit('code.ts', 'const first = 1;', 'changed', cancelled.signal));
    await writeFile(join(directory, 'bom.ts'), '\uFEFFconst first = 1;\r\nconst second = 2;\r\n');
    const bom = await files.read('bom.ts');
    const editedBom = await files.edit('bom.ts', 'const second = 2;', 'const second = 3;', signal, bom.hash);
    assert.equal(await readFile(join(directory, 'bom.ts'), 'utf8'), '\uFEFFconst first = 1;\r\nconst second = 3;\r\n');
    assert.equal(await files.verify(editedBom), true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('line range reads return complete-file evidence and explicit navigation without full text', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada file range '));
  const files = new WorkspaceFiles(directory);
  try {
    await writeFile(join(directory, 'large.txt'), 'one\r\ntwo\r\nthree\r\nfour\r\n');
    const full = await files.read('large.txt');
    const range = await files.read('large.txt', { startLine: 2, lineCount: 2 });
    assert.equal(range.text, 'two\r\nthree\r\n');
    assert.equal(range.hash, full.hash); assert.equal(range.bytes, full.bytes);
    assert.equal(range.startLine, 2); assert.equal(range.endLine, 3); assert.equal(range.totalLines, 4); assert.equal(range.nextLine, 4);
    await assert.rejects(() => files.read('large.txt', { startLine: 0, lineCount: 2 }), /positive/);
    await assert.rejects(() => files.read('large.txt', { startLine: 8, lineCount: 2 }), /past the end/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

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
