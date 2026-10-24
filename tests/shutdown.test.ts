import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { startServer } from '../apps/server/src/http.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada shutdown '));
  return { directory,
    async close() {
      assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada shutdown '));
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } };
}

async function call(port: number, token: string, path: string, body?: unknown) {
  return fetch(`http://127.0.0.1:${port}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
}

test('shutdown requires confirmation and stops the listener without exiting the test process', async () => {
  const f = await fixture();
  const server = await startServer(f.directory);
  try {
    const { port, token } = server.connection;
    assert.equal((await call(port, token, '/v1/shutdown', {})).status, 400);
    assert.equal((await call(port, token, '/v1/shutdown', { confirm: false })).status, 400);
    assert.equal((await call(port, '0'.repeat(64), '/v1/shutdown', { confirm: true })).status, 401);
    const health = await call(port, token, '/v1/health');
    assert.equal(health.status, 200);
    const response = await call(port, token, '/v1/shutdown', { confirm: true });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { stopping: true });
    await assert.rejects(call(port, token, '/v1/health'), /fetch failed|ECONNREFUSED|other side closed/);
  } finally { await f.close(); }
});

test('the stopper exits quietly without a server record and stops a real server process', async () => {
  const stopper = resolve('dist/server/stop-server.cjs');
  const empty = await fixture();
  try {
    const idle = await new Promise<{ code: number; out: string }>(resolvePromise => {
      execFile(process.execPath, [stopper, empty.directory], (error, stdout, stderr) => {
        resolvePromise({ code: error && 'code' in error ? Number(error.code) : 0, out: `${stdout}${stderr}` });
      });
    });
    assert.equal(idle.code, 0); assert.match(idle.out, /No server record/);
  } finally { await empty.close(); }
  const f = await fixture();
  const child = (await import('node:child_process')).spawn(process.execPath, [resolve('dist/server/main.cjs'), f.directory], { stdio: 'ignore', windowsHide: true });
  try {
    let record: { port: number; token: string; pid: number; instanceId: string } | null = null;
    for (let waited = 0; waited < 30_000; waited += 250) {
      await new Promise(resolve => setTimeout(resolve, 250));
      try { record = JSON.parse(await readFile(join(f.directory, 'connection.json'), 'utf8')); break; }
      catch { if (child.exitCode !== null) throw new Error('The server process exited during startup.'); }
    }
    assert.ok(record);
    const health = await call(record.port, record.token, '/v1/health');
    assert.equal(health.status, 200);
    const stopped = await new Promise<{ code: number; out: string }>(resolvePromise => {
      execFile(process.execPath, [stopper, f.directory], (error, stdout, stderr) => {
        resolvePromise({ code: error && 'code' in error ? Number(error.code) : 0, out: `${stdout}${stderr}` });
      });
    });
    assert.equal(stopped.code, 0); assert.match(stopped.out, /Server stopped/);
    await assert.rejects(call(record.port, record.token, '/v1/health'), /fetch failed|ECONNREFUSED|other side closed/);
    assert.equal(child.exitCode !== null || await waitExit(child, record.pid), true);
  } finally {
    try { child.kill(); } catch { /* already gone */ }
    await f.close();
  }
});

async function waitExit(child: import('node:child_process').ChildProcess, pid: number) {
  for (let waited = 0; waited < 15_000; waited += 250) {
    await new Promise(resolve => setTimeout(resolve, 250));
    if (child.exitCode !== null) return true;
    try { process.kill(pid, 0); } catch { return true; }
  }
  return child.exitCode !== null;
}

test('the server entry point exits after graceful cleanup even with a retained Node handle', async () => {
  const f = await fixture();
  const entry = resolve('dist/server/main.cjs');
  const script = 'setInterval(() => {}, 1000); process.argv = [process.execPath, process.argv[1], process.argv[2]]; require(process.argv[1]);';
  const child = (await import('node:child_process')).spawn(process.execPath, ['-e', script, entry, f.directory], { stdio: 'ignore', windowsHide: true });
  try {
    let record: { port: number; token: string } | null = null;
    for (let waited = 0; waited < 30_000; waited += 100) {
      await new Promise(resolve => setTimeout(resolve, 100));
      try { record = JSON.parse(await readFile(join(f.directory, 'connection.json'), 'utf8')); break; }
      catch { if (child.exitCode !== null) throw new Error('The server process exited during startup.'); }
    }
    assert.ok(record);
    const response = await call(record.port, record.token, '/v1/shutdown', { confirm: true });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { stopping: true });
    for (let waited = 0; child.exitCode === null && waited < 5_000; waited += 100) await new Promise(resolve => setTimeout(resolve, 100));
    await assert.rejects(readFile(join(f.directory, 'connection.json')), { code: 'ENOENT' });
    await assert.rejects(call(record.port, record.token, '/v1/health'), /fetch failed|ECONNREFUSED|other side closed/);
    assert.equal(child.exitCode, 0, 'A drained server must release its process so the installer can replace its files.');
  } finally {
    if (child.exitCode === null) {
      const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
      child.kill(); await exited;
    }
    await f.close();
  }
});

for (const mode of ['startup', 'ready', 'cleanup-failure'] as const) {
  test(`entry point shutdown drains ${mode === 'ready' ? 'a ready runtime' : mode === 'startup' ? 'startup before resume' : 'startup without hiding cleanup failure'}`, async () => {
    const f = await fixture();
    const entry = resolve('dist/server/main.cjs');
    const script = `
      const fs = require('node:fs'), promises = require('node:fs/promises'), path = require('node:path');
      setInterval(() => {}, 1000);
      process.argv = [process.execPath, process.argv[1], process.argv[2]];
      if (${JSON.stringify(mode)} !== 'ready') {
        let releaseRead, releaseUnlink;
        const readGate = new Promise(resolve => { releaseRead = resolve; });
        const unlinkGate = new Promise(resolve => { releaseUnlink = resolve; });
        process.on('message', message => { if (message === 'release-read') releaseRead(); });
        const read = promises.readFile, unlink = promises.unlink, reject = Promise.reject;
        promises.readFile = async function(file, ...args) {
          if (path.basename(String(file)) === 'home-migration.json' && fs.existsSync(path.join(path.dirname(String(file)), 'connection.json'))) {
            process.send('startup-held'); await readGate;
          }
          return read.call(this, file, ...args);
        };
        Promise.reject = function(reason) {
          if (reason?.message === 'The server is closing.') { process.send('resume-rejected'); releaseUnlink(); }
          return reject.call(this, reason);
        };
        promises.unlink = async function(file, ...args) {
          if (path.basename(String(file)) === 'connection.json') {
            await unlinkGate;
            if (${JSON.stringify(mode)} === 'cleanup-failure') throw new Error('Injected descriptor cleanup failure.');
          }
          return unlink.call(this, file, ...args);
        };
      }
      require(process.argv[1]);
    `;
    const child = (await import('node:child_process')).spawn(process.execPath, ['-e', script, entry, f.directory], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true });
    let stderr = ''; child.stderr!.on('data', value => { stderr += value; });
    const messages = new Set<unknown>(); child.on('message', message => messages.add(message));
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
    const until = Date.now() + 30_000;
    const waitFor = async (condition: () => boolean) => {
      while (!condition() && Date.now() < until && child.exitCode === null) await new Promise(resolve => setTimeout(resolve, 10));
      assert.ok(condition(), `Entry point did not reach the expected state. ${stderr}`);
    };
    try {
      let record: { port: number; token: string } | undefined;
      while (!record && Date.now() < until && child.exitCode === null) {
        try { record = JSON.parse(await readFile(join(f.directory, 'connection.json'), 'utf8')); }
        catch { await new Promise(resolve => setTimeout(resolve, 10)); }
      }
      assert.ok(record, stderr);
      if (mode === 'ready') {
        let ready = false;
        while (!ready && Date.now() < until) {
          ready = !(await (await call(record.port, record.token, '/v1/health')).json() as { maintenance: boolean }).maintenance;
          if (!ready) await new Promise(resolve => setTimeout(resolve, 10));
        }
        assert.ok(ready);
      } else await waitFor(() => messages.has('startup-held'));
      const response = await call(record.port, record.token, '/v1/shutdown', { confirm: true });
      assert.equal(response.status, 200); assert.deepEqual(await response.json(), { stopping: true });
      if (mode !== 'ready') { child.send('release-read'); await waitFor(() => messages.has('resume-rejected')); }
      await waitFor(() => child.exitCode !== null);
      await assert.rejects(call(record.port, record.token, '/v1/health'), /fetch failed|ECONNREFUSED|other side closed/);
      if (mode === 'cleanup-failure') {
        assert.equal(child.exitCode, 1, stderr);
        assert.match(stderr, /Injected descriptor cleanup failure/);
        await readFile(join(f.directory, 'connection.json'));
      } else {
        assert.equal(child.exitCode, 0, stderr);
        await assert.rejects(readFile(join(f.directory, 'connection.json')), { code: 'ENOENT' });
        assert.doesNotMatch(stderr, /The server is closing/);
      }
    } finally {
      if (child.exitCode === null) { child.kill(); await exited; }
      await f.close();
    }
  });
}

test('older server without a shutdown route has a distinct safe result', async () => {
  const f = await fixture();
  const token = 'a'.repeat(64), instanceId = 'legacy-instance';
  const server = createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    if (request.url === '/v1/health') response.end(JSON.stringify({ instanceId }));
    else { response.statusCode = 404; response.end('{}'); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as import('node:net').AddressInfo).port;
    await writeFile(join(f.directory, 'connection.json'), JSON.stringify({ port, token, instanceId, pid: process.pid }));
    const result = await new Promise<{ code: number; out: string }>(resolvePromise => {
      execFile(process.execPath, [resolve('dist/server/stop-server.cjs'), f.directory], (error, stdout, stderr) => {
        resolvePromise({ code: error && 'code' in error ? Number(error.code) : 0, out: `${stdout}${stderr}` });
      });
    });
    assert.equal(result.code, 20);
    assert.match(result.out, /older Ada server/i);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await f.close(); }
});
