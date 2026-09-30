import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, copyFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installAda } from '../apps/desktop/src/setup/install.ts';
import { readInstallation } from '../apps/desktop/src/installation.ts';
import { ensureServer } from '../apps/desktop/src/connection.ts';

test('component installation preserves unselected code and client-only installs cannot start a local server', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada component test ')), source = join(root, 'source'), data = join(root, 'owner');
  try {
    await mkdir(join(source, 'resources', 'server'), { recursive: true });
    await mkdir(join(source, 'resources', 'app'), { recursive: true });
    await mkdir(join(source, 'resources', 'manager'), { recursive: true });
    await copyFile(process.execPath, join(source, 'resources', 'server', 'node.exe'));
    await writeFile(join(source, 'Ada.exe'), 'fixture executable');
    await writeFile(join(source, 'resources', 'app', 'main.cjs'), 'shared launcher');
    await writeFile(join(source, 'resources', 'app', 'desktop-entry.cjs'), 'client-one');
    await writeFile(join(source, 'resources', 'server', 'stop-server.cjs'), 'process.exit(0)');
    await writeFile(join(source, 'resources', 'server', 'runtime.json'), JSON.stringify({ schema: 15 }));
    await writeFile(join(source, 'resources', 'server', 'main.cjs'), 'server-one');
    await writeFile(join(source, 'resources', 'manager', 'renderer.js'), 'manager-one');
    const first = await installAda(source, data, () => {}, { client: true, server: false });
    assert.deepEqual(first.components, { client: true, server: false });
    await assert.rejects(stat(join(first.target, 'resources', 'server')), { code: 'ENOENT' });
    await assert.rejects(ensureServer(data, process.execPath, 'does-not-exist'), /Server is stopped/);
    await writeFile(join(source, 'resources', 'app', 'desktop-entry.cjs'), 'client-two');
    const second = await installAda(source, data, () => {}, { client: false, server: true });
    assert.deepEqual(second.components, { client: true, server: true });
    assert.equal(await readFile(join(second.target, 'resources', 'app', 'desktop-entry.cjs'), 'utf8'), 'client-one');
    assert.equal(await readFile(join(second.target, 'resources', 'server', 'main.cjs'), 'utf8'), 'server-one');
    await writeFile(join(source, 'resources', 'server', 'main.cjs'), 'server-two');
    await writeFile(join(source, 'resources', 'server', 'stop-server.cjs'), 'process.exit(1)');
    await installAda(source, data, () => {}, { client: true, server: false });
    assert.equal(await readFile(join(second.target, 'resources', 'server', 'main.cjs'), 'utf8'), 'server-one');
    assert.equal(await readFile(join(second.target, 'resources', 'app', 'desktop-entry.cjs'), 'utf8'), 'client-two');
    assert.deepEqual((await readInstallation(data)).components, { client: true, server: true });
    await assert.rejects(installAda(source, data, () => {}, { client: false, server: false }), /Choose a client/);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
