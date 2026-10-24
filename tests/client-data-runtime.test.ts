import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openDatabase } from '../apps/server/src/security/database.ts';

const probe = process.argv.indexOf('--client-binding-probe');
if (probe >= 0) {
  Object.defineProperty(process.versions, 'electron', { value: 'client-only-fixture', configurable: true });
  Object.defineProperty(process, 'resourcesPath', { value: process.argv[probe + 1], configurable: true });
  const db = openDatabase(':memory:');
  try { db.exec("CREATE TABLE local_fixture(value TEXT); INSERT INTO local_fixture VALUES ('client draft storage');"); assert.equal(db.prepare('SELECT value FROM local_fixture').pluck().get(), 'client draft storage'); }
  finally { db.close(); }
  process.exit(0);
} else test('Electron can open native local storage using only the client host binding', { skip: process.platform !== 'win32' }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada client native storage ')), resources = join(root, 'resources');
  const client = join(resources, 'plugin-host'), installed = dirname(createRequire(__filename).resolve('better-sqlite3/package.json'));
  const target = join(client, 'node_modules/better-sqlite3');
  try {
    await mkdir(join(target, 'prebuilds'), { recursive: true });
    await copyFile(join(installed, 'package.json'), join(target, 'package.json'));
    await copyFile(join(installed, 'prebuilds', `${process.platform}-${process.arch}.node`), join(target, 'prebuilds', `${process.platform}-${process.arch}.node`));
    await writeFile(join(client, 'runtime.json'), '{}');
    await mkdir(join(resources, 'app'));
    const entry = join(resources, 'app/client-binding-probe.cjs'); await copyFile(__filename, entry);
    await promisify(execFile)(process.execPath, [entry, '--client-binding-probe', resources], { windowsHide: true, timeout: 15_000, env: { ...process.env, NODE_PATH: dirname(installed) } });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
