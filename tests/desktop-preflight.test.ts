import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

test('desktop UI preflight rejects a missing compiled entry before any launch and accepts a built fixture', async () => {
  const { requireDesktopEntry } = await import(pathToFileURL(resolve('scripts/desktop-preflight.mjs')).href);
  const root = await mkdtemp(join(tmpdir(), 'Ada desktop preflight '));
  let launches = 0;
  const launch = async () => { await requireDesktopEntry(root); launches++; };
  try {
    await assert.rejects(launch(), error => {
      assert.ok(error instanceof Error); assert.ok(error.message.includes('dist')); assert.ok(error.message.includes('npm run build')); return true;
    });
    assert.equal(launches, 0);
    await assert.rejects(promisify(execFile)(process.execPath, [resolve('scripts/test-attachments.mjs')], { cwd: root, windowsHide: true }), error => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes('Desktop build entry is missing'));
      assert.ok(error.message.includes('npm run build'));
      return true;
    });
    const entry = join(root, 'dist', 'desktop', 'main.cjs');
    await mkdir(entry, { recursive: true });
    await assert.rejects(launch(), /npm run build/);
    assert.equal(launches, 0);
    await rm(entry, { recursive: true }); await writeFile(entry, '// Compiled fixture');
    assert.equal(await requireDesktopEntry(root), entry);
    await launch(); assert.equal(launches, 1);
  } finally {
    assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith('Ada desktop preflight '));
    await rm(root, { recursive: true, force: true });
  }
});
