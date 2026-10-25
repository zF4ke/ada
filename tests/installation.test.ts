import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, copyFile, stat, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { installAda as installCandidate } from '../apps/desktop/src/setup/install.ts';
import { readInstallation } from '../apps/desktop/src/installation.ts';
import { ensureServer } from '../apps/desktop/src/connection.ts';
import { createHash, randomUUID } from 'node:crypto';
import { RuntimeReleases } from '../apps/server/src/self-change/releases.ts';

// These component fixtures contain text executables. Startup qualification has separate process fixtures.
const installAda: typeof installCandidate = (source, data, report, updates, choice) => installCandidate(source, data, report, updates, choice,
  { worker: false, runningDesktop: async () => false, stop: async () => {}, verify: async () => {}, restart: async () => {} });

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
    await writeFile(join(source, 'resources', 'server', 'runtime.json'), JSON.stringify({ schema: 18 }));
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

test('server-only updates retain the adopted client bytes and its Electron executable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada component retention ')), source = join(root, 'source'), data = join(root, 'owner');
  const sourceCommit = 'a'.repeat(40);
  try {
    for (const folder of ['resources/server', 'resources/app', 'resources/manager']) await mkdir(join(source, folder), { recursive: true });
    await copyFile(process.execPath, join(source, 'resources/server/node.exe'));
    await writeFile(join(source, 'Ada.exe'), 'client engine one');
    await writeFile(join(source, 'Uninstall.exe'), 'uninstaller one');
    await writeFile(join(source, 'resources/server/stop-server.cjs'), 'process.exit(0)');
    await writeFile(join(source, 'resources/server/runtime.json'), JSON.stringify({ schema: 18, build: { commit: sourceCommit } }));
    await writeFile(join(source, 'resources/server/source-integration.json'), JSON.stringify({ version: 1, buildCommit: sourceCommit, supportedCommits: [sourceCommit] }));
    await writeFile(join(source, 'resources/app/main.cjs'), 'launcher one');
    await writeFile(join(source, 'resources/app/desktop-entry.cjs'), 'client one');
    await writeFile(join(source, 'resources/app/desktop.json'), JSON.stringify({ electron: '44.4.5' }));
    await mkdir(join(source, 'resources/plugin-host'), { recursive: true });
    await writeFile(join(source, 'resources/plugin-host/obsolete.txt'), 'previous helper file');
    await installAda(source, data, () => {});
    const id = randomUUID(), folder = join(data, 'runtime-releases', id);
    await mkdir(join(folder, 'desktop'), { recursive: true });
    const payloads = { 'runtime-entry.cjs': 'server self update', 'desktop/desktop-entry.cjs': 'client self update', 'desktop/main.cjs': 'old sealed launcher',
      'desktop/desktop.json': JSON.stringify({ electron: '44.4.5', build: { sourceHash: 'a'.repeat(64) } }),
      'plugin-host/builtin-inventory.json': JSON.stringify({ format: 1, releaseDigest: 'a'.repeat(64), packages: [] }), 'plugin-host/worker-marker.txt': 'exact adopted client helper' };
    const files = [];
    for (const [path, text] of Object.entries(payloads)) {
      await mkdir(dirname(join(folder, path)), { recursive: true });
      await writeFile(join(folder, path), text);
      files.push({ path, bytes: Buffer.byteLength(text), hash: createHash('sha256').update(text).digest('hex') });
    }
    const manifest = { version: 1, id, proposalId: randomUUID(), evaluationId: randomUUID(), createdAt: new Date().toISOString(), sourceCommit, sourceHash: 'a'.repeat(64),
      metadata: { protocol: 1, schema: 18, build: { version: 'fixture', commit: null, sourceHash: 'a'.repeat(64), node: process.version }, desktop: { electron: '44.4.5', sourceHash: 'a'.repeat(64) } }, files };
    await writeFile(join(folder, 'release.json'), JSON.stringify(manifest));
    const reference = { id, hash: createHash('sha256').update(JSON.stringify(manifest)).digest('hex') }, releases = new RuntimeReleases(data);
    await releases.select(reference, null, randomUUID());
    await writeFile(join(source, 'Ada.exe'), 'client engine two');
    await writeFile(join(source, 'Uninstall.exe'), 'uninstaller two');
    await writeFile(join(source, 'resources/app/main.cjs'), 'launcher two');
    await writeFile(join(source, 'resources/app/desktop-entry.cjs'), 'client two');
    await installAda(source, data, () => {}, { client: false, server: true });
    assert.equal((await releases.selection())?.current, null);
    assert.equal(await readFile(join(data, 'app/Ada.exe'), 'utf8'), 'client engine one');
    assert.equal(await readFile(join(data, 'app/Uninstall.exe'), 'utf8'), 'uninstaller two');
    assert.equal(await readFile(join(data, 'app/resources/app/desktop-entry.cjs'), 'utf8'), 'client self update');
    assert.equal(await readFile(join(data, 'app/resources/app/main.cjs'), 'utf8'), 'launcher two');
    assert.equal(await readFile(join(data, 'app/resources/plugin-host/worker-marker.txt'), 'utf8'), 'exact adopted client helper');
    await assert.rejects(stat(join(data, 'app/resources/plugin-host/obsolete.txt')), { code: 'ENOENT' });
    // An explicitly installed client takes precedence over the old shared release.
    await releases.select(reference, null, randomUUID());
    await mkdir(join(data, 'desktop'), { recursive: true });
    await writeFile(join(data, 'desktop/runtime-installed.json'), JSON.stringify({ reference }));
    await writeFile(join(data, 'app/resources/app/desktop-entry.cjs'), 'separately installed client');
    await installAda(source, data, () => {}, { client: false, server: true });
    assert.equal(await readFile(join(data, 'app/resources/app/desktop-entry.cjs'), 'utf8'), 'separately installed client');
    await rm(join(source, 'Uninstall.exe'));
    await installAda(source, data, () => {}, { client: true, server: true });
    assert.equal(await readFile(join(data, 'app/Uninstall.exe'), 'utf8'), 'uninstaller two', 'A checked source package retains the installed NSIS uninstaller.');
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
});
