import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareOfflineElectron } from '../apps/server/src/self-change/offline-electron.ts';
import type { WindowsProcess } from '../apps/server/src/work/process.ts';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const version = '44.9.3', name = `electron-v${version}-win32-x64.zip`;
const key = createHash('sha256').update(`https://github.com/electron/electron/releases/download/v${version}`).digest('hex');
async function file(path: string, bytes: string | Buffer) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes); }
for (const state of ['missing', 'altered', 'valid'] as const) test(`offline Electron ${state} archive ${state === 'valid' ? 'uses the official installer with a private verified cache' : 'fails before installer execution'}`, { skip: process.platform !== 'win32' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada offline Electron ')), repository = join(directory, 'candidate'), electron = join(repository, 'node_modules/electron'), cacheRoot = join(directory, 'cache');
  const archive = join(cacheRoot, key, name), bytes = Buffer.from('pinned archive fixture bytes');
  let executions = 0, privateCache = '';
  try {
    await file(join(electron, 'package.json'), JSON.stringify({ name: 'electron', version }));
    await file(join(electron, 'checksums.json'), JSON.stringify({ [name]: createHash('sha256').update(bytes).digest('hex') }));
    if (state !== 'missing') await file(archive, state === 'valid' ? bytes : Buffer.from('altered archive'));
    const processes: Pick<WindowsProcess, 'run'> = { async run(request) {
      executions++;
      assert.equal(request.arguments[0], '--require'); assert.equal(request.arguments[2], join(electron, 'install.js'));
      const blocked = await promisify(execFile)(process.execPath, [request.arguments[0]!, request.arguments[1]!, '-e', "fetch('http://127.0.0.1:9').catch(error=>{console.log(error.message);try{require('node:net').connect(9,'127.0.0.1');}catch(error){console.log(error.message);}});"], { windowsHide: true });
      assert.equal(blocked.stdout.trim().split(/\r?\n/).filter(line => line === 'Network access is disabled during offline Electron preparation.').length, 2);
      privateCache = request.environment!.electron_config_cache!;
      assert.notEqual(privateCache, cacheRoot);
      assert.deepEqual(await readFile(join(privateCache, key, name)), bytes);
      assert.equal(request.environment!.ELECTRON_INSTALL_PLATFORM, 'win32'); assert.equal(request.environment!.ELECTRON_INSTALL_ARCH, 'x64');
      assert.equal(request.environment!.ELECTRON_MIRROR, undefined);
      await file(join(electron, 'dist/version'), version); await file(join(electron, 'path.txt'), 'electron.exe'); await file(join(electron, 'dist/electron.exe'), 'Fixture installer result.');
      return { outcome: 'exited', started: true, released: true, exitCode: 0, stdout: '', stderr: '', outputBytes: 0, truncated: false };
    } };
    const options = { directory, nodeExecutable: process.execPath, processes, signal: new AbortController().signal, authorize: async () => true, cacheRoot };
    if (state === 'valid') {
      await prepareOfflineElectron(repository, options); assert.equal(executions, 1);
      await assert.rejects(lstat(privateCache), { code: 'ENOENT' });
      await rm(archive); await prepareOfflineElectron(repository, options); assert.equal(executions, 1, 'An already provisioned runtime must not invoke installation again.');
    } else {
      await assert.rejects(prepareOfflineElectron(repository, options), state === 'missing' ? /missing from the offline cache/ : /pinned checksum/);
      assert.equal(executions, 0);
      await assert.rejects(lstat(join(electron, 'path.txt')), { code: 'ENOENT' });
    }
  } finally { assert.equal(dirname(resolve(directory)), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
