import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';

const root = resolve('release/Ada-verification');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const read = path => readFile(path, 'utf8').then(JSON.parse).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
for (const fail of [false, true]) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada desktop engine verification '));
  const id = randomUUID(), nonce = randomUUID(), folder = join(directory, 'engine-releases/handoffs', id);
  let prior, worker, ready;
  try {
    await mkdir(folder, { recursive: true });
    prior = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { windowsHide: true, stdio: 'ignore' });
    await new Promise((resolve, reject) => { prior.once('spawn', resolve); prior.once('error', reject); });
    const request = { version: 1, id, nonce, previousPid: prior.pid, target: join(root, fail ? 'missing-candidate.exe' : 'Ada.exe'), fallback: join(root, 'Ada.exe'), reference: null };
    await writeFile(join(folder, 'desktop-request.json'), JSON.stringify(request));
    worker = spawn(join(root, 'resources/server/node.exe'), [join(root, 'resources/server/engine-desktop-worker.cjs'), directory, id], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let diagnostics = ''; worker.stderr.on('data', value => { diagnostics += value; });
    await delay(300); prior.kill();
    const deadline = Date.now() + 45_000;
    let result;
    while (!(result = await read(join(folder, 'desktop-result.json')))) {
      if (worker.exitCode !== null || Date.now() >= deadline) throw new Error(`Desktop engine check did not finish: ${diagnostics}`);
      await delay(100);
    }
    ready = await read(join(folder, 'desktop-ready.json'));
    assert.equal(ready.nonce, nonce); assert.ok(ready.pid > 0);
    assert.equal(result.status, fail ? 'restored' : 'ready');
    let connection;
    while (!(connection = await read(join(directory, 'connection.json')))) {
      if (Date.now() >= deadline) throw new Error('The opened desktop did not connect to its server.');
      await delay(100);
    }
    const health = await fetch(`http://127.0.0.1:${connection.port}/v1/health`, { headers: { Authorization: `Bearer ${connection.token}` } });
    assert.equal(health.status, 200);
    console.log(`PASS: actual Electron ${fail ? 'fallback after missing executable' : 'handoff'} and standalone server readiness.`);
  } finally {
    ready ??= await read(join(folder, 'desktop-ready.json'));
    // All process identities come from this freshly created fixture directory.
    if (ready?.pid) {
      try { execFileSync(join(process.env.SystemRoot, 'System32/taskkill.exe'), ['/PID', String(ready.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* Already exited. */ }
    }
    const connection = await read(join(directory, 'connection.json'));
    if (connection?.pid) { try { process.kill(connection.pid); } catch { /* Already exited. */ } }
    prior?.kill(); worker?.kill(); await delay(400);
    assert.equal(dirname(directory), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada desktop engine verification '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
