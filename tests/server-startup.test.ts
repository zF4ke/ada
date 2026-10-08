import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createPipeServer } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, appendFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureServer, readConnection } from '../apps/desktop/src/connection.ts';
import { readStartupStatus, saveStartupStatus, updateStartupStatus, startupReporter, startupFailure } from '../apps/server/src/startup-status.ts';
import { serverStartupPolicy } from '../apps/desktop/src/server-startup.ts';
import { ownershipName } from '../apps/server/src/self-change/engine-handoff.ts';
import { EngineState } from '../apps/server/src/self-change/engine-state.ts';

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function fixture(delayMs = 0, exitCode?: number) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada startup test '));
  await writeFile(join(directory, 'installation.json'), JSON.stringify({ version: 1, components: { client: true, server: true }, startup: { clientAtLogin: true, serverAtLogin: true } }));
  await writeFile(join(directory, 'fixture.json'), JSON.stringify({ delayMs, exitCode }));
  return directory;
}
async function cleanup(directory: string) {
  const status = await readStartupStatus(directory);
  if (status?.serverPid) { try { process.kill(status.serverPid); } catch { /* The exact fixture process has already exited. */ } }
  const starts = await readFile(join(directory, 'starts.txt'), 'utf8').catch(() => '');
  for (const pid of starts.trim().split('\n').map(Number).filter(pid => Number.isSafeInteger(pid) && pid > 0 && pid !== status?.serverPid)) {
    try { process.kill(pid); } catch { /* These identities were written only by this fixture's children. */ }
  }
  await sleep(150);
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
async function serverFixture(directory: string) {
  const config = JSON.parse(await readFile(join(directory, 'fixture.json'), 'utf8')) as { delayMs: number; exitCode?: number; blockStatusWrite?: boolean };
  const report = startupReporter(directory, process.argv.slice(3));
  await appendFile(join(directory, 'starts.txt'), `${process.pid}\n`);
  await report('starting-runtime');
  if (config.exitCode) { process.exit(config.exitCode); }
  await sleep(config.delayMs);
  const instanceId = randomUUID(), token = 'a'.repeat(64);
  const server = createServer((request, response) => {
    if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
    response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ instanceId }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  await report('listening');
  if (config.blockStatusWrite) {
    const writer = createPipeServer(socket => socket.destroy());
    const address = await statusWriteAddress(directory);
    await new Promise<void>(resolve => writer.listen(address, resolve));
  }
  await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, port: address.port, token, instanceId }));
  process.once('SIGTERM', () => server.close(() => process.exit(0)));
}

async function statusWriteAddress(directory: string) { return `${await ownershipName(directory, 'handoff')}-startup-status`; }

if (process.argv.includes('--ada-startup-attempt')) {
  void serverFixture(process.argv[2]!).catch(async error => {
    await writeFile(join(process.argv[2]!, 'fixture-error.txt'), error instanceof Error ? error.message : 'Fixture startup failed.');
    process.exit(1);
  });
} else if (process.argv[2] === '--startup-caller') {
  void ensureServer(process.argv[3]!, process.execPath, __filename).then(() => process.exit(0), () => process.exit(1));
} else {
  test('cold initialization can complete after the former eight-second deadline', async () => {
    const directory = await fixture(9000);
    try {
      const connection = await ensureServer(directory, process.execPath, __filename);
      assert.equal((await readConnection(directory)).instanceId, connection.instanceId);
      assert.equal((await readStartupStatus(directory))?.phase, 'ready');
    } finally { await cleanup(directory); }
  });

  test('concurrent client and login callers launch one server and share verified readiness', async () => {
    const directory = await fixture(500);
    try {
      const callers = [0, 1].map(() => spawn(process.execPath, [__filename, '--startup-caller', directory], { stdio: 'ignore', windowsHide: true }));
      const codes = await Promise.all(callers.map(child => new Promise(resolve => child.once('exit', resolve))));
      assert.deepEqual(codes, [0, 0]);
      assert.equal((await readFile(join(directory, 'starts.txt'), 'utf8')).trim().split('\n').length, 1);
      assert.equal((await readStartupStatus(directory))?.phase, 'ready');
      await ensureServer(directory, join(directory, 'absent.exe'), __filename);
      assert.equal((await readFile(join(directory, 'starts.txt'), 'utf8')).trim().split('\n').length, 1);
    } finally { await cleanup(directory); }
  });

  test('a startup owner closing while another caller joins can transfer launch ownership', async () => {
    const directory = await fixture();
    const address = `${await ownershipName(directory, 'handoff')}-server-startup`;
    const owner = createPipeServer(socket => { owner.close(); socket.destroy(); });
    await new Promise<void>(resolve => owner.listen(address, resolve));
    try {
      const connection = await ensureServer(directory, process.execPath, __filename, AbortSignal.timeout(2500));
      assert.equal((await readConnection(directory)).instanceId, connection.instanceId);
    } finally { if (owner.listening) owner.close(); await cleanup(directory); }
  });

  test('a known backend exit is retained and reported without waiting for a readiness timeout', async () => {
    const directory = await fixture(0, 17);
    const started = Date.now();
    try {
      await assert.rejects(ensureServer(directory, process.execPath, __filename), /exited before it became ready \(exit 17\)/);
      assert.ok(Date.now() - started < 3000);
      const status = await readStartupStatus(directory);
      assert.equal(status?.phase, 'failed'); assert.equal(status?.failure, 'server_exited'); assert.equal(status?.exitCode, 17);
    } finally { await cleanup(directory); }
  });

  test('paused homes do not launch and cancellation does not stop another caller’s server', async () => {
    const directory = await fixture(400);
    try {
      const controller = new AbortController();
      const cancelled = ensureServer(directory, process.execPath, __filename, controller.signal);
      const ready = ensureServer(directory, process.execPath, __filename);
      controller.abort(new Error('Fixture cancelled.'));
      await assert.rejects(cancelled, /Fixture cancelled/);
      await ready;
      await writeFile(join(directory, 'installation.json'), JSON.stringify({ version: 1, components: { client: true, server: true }, startup: { clientAtLogin: true, serverAtLogin: true }, serverPaused: true }));
      await assert.rejects(ensureServer(directory, process.execPath, __filename), /Server is stopped/);
      assert.equal((await readFile(join(directory, 'starts.txt'), 'utf8')).trim().split('\n').length, 1);
    } finally { await cleanup(directory); }
  });

  test('stalled startup has a bounded safe outcome', async () => {
    const directory = await fixture(10_000);
    const inactivity = serverStartupPolicy.inactivityTimeoutMs;
    serverStartupPolicy.inactivityTimeoutMs = 250;
    try {
      await assert.rejects(ensureServer(directory, process.execPath, __filename), /stopped making progress/);
      assert.equal((await readStartupStatus(directory))?.failure, 'startup_stalled');
    } finally { serverStartupPolicy.inactivityTimeoutMs = inactivity; await cleanup(directory); }
  });

  test('a recognized engine handoff uses its own deadline rather than ordinary phase inactivity', async () => {
    const directory = await fixture(500), state = new EngineState(directory);
    const inactivity = serverStartupPolicy.inactivityTimeoutMs;
    serverStartupPolicy.inactivityTimeoutMs = 150;
    try {
      await state.prepare({ version: 1, installed: { node: process.execPath, server: __filename, desktop: __filename }, checkpointId: randomUUID(), module: null, phase: 'prepared',
        request: { id: randomUUID(), taskId: null, target: null, expected: null, mode: 'restore', reason: 'Isolated startup handoff fixture.', createdAt: new Date().toISOString() } });
      const connection = await ensureServer(directory, process.execPath, __filename);
      assert.equal((await readConnection(directory)).instanceId, connection.instanceId);
      assert.equal((await readStartupStatus(directory))?.phase, 'ready');
    } finally { serverStartupPolicy.inactivityTimeoutMs = inactivity; await cleanup(directory); }
  });

  test('a stalled recognized handoff still has an absolute readiness deadline', async () => {
    const directory = await fixture(10_000), state = new EngineState(directory);
    const timeout = serverStartupPolicy.handoffTimeoutMs;
    serverStartupPolicy.handoffTimeoutMs = 250;
    try {
      await state.prepare({ version: 1, installed: { node: process.execPath, server: __filename, desktop: __filename }, checkpointId: randomUUID(), module: null, phase: 'prepared',
        request: { id: randomUUID(), taskId: null, target: null, expected: null, mode: 'restore', reason: 'Isolated stalled handoff fixture.', createdAt: new Date().toISOString() } });
      await assert.rejects(ensureServer(directory, process.execPath, __filename), /did not finish startup within its recovery window/);
      assert.equal((await readStartupStatus(directory))?.failure, 'startup_timed_out');
    } finally { serverStartupPolicy.handoffTimeoutMs = timeout; await cleanup(directory); }
  });

  test('verified health remains successful when a status writer is unavailable', async () => {
    const directory = await fixture();
    await writeFile(join(directory, 'fixture.json'), JSON.stringify({ delayMs: 0, blockStatusWrite: true }));
    const inactivity = serverStartupPolicy.inactivityTimeoutMs;
    serverStartupPolicy.inactivityTimeoutMs = 250;
    try {
      const connection = await ensureServer(directory, process.execPath, __filename);
      assert.equal((await readConnection(directory)).instanceId, connection.instanceId);
    } finally { serverStartupPolicy.inactivityTimeoutMs = inactivity; await cleanup(directory); }
  });

  test('unavailable progress retention cannot abort backend initialization', async () => {
    const directory = await fixture(), attemptId = randomUUID();
    const writer = createPipeServer(socket => socket.destroy());
    const address = await statusWriteAddress(directory);
    await new Promise<void>(resolve => writer.listen(address, resolve));
    try {
      await assert.doesNotReject(startupReporter(directory, ['--ada-startup-attempt', attemptId])('opening-storage'));
    } finally { await new Promise<void>(resolve => writer.close(() => resolve())); await cleanup(directory); }
  });

  test('unwritable startup diagnostics cannot prevent authenticated server readiness or mask a backend exit', async () => {
    for (const exitCode of [undefined, 17]) {
      const directory = await fixture(0, exitCode);
      await mkdir(join(directory, 'server-startup.json'));
      try {
        if (exitCode) await assert.rejects(ensureServer(directory, process.execPath, __filename), /exited before it became ready \(exit 17\)/);
        else {
          const connection = await ensureServer(directory, process.execPath, __filename);
          assert.equal((await readConnection(directory)).instanceId, connection.instanceId);
        }
      } finally { await cleanup(directory); }
    }
  });

  test('late startup reports cannot overwrite a newer attempt or a verified ready outcome', async () => {
    const directory = await fixture();
    const attemptId = randomUUID(), nextId = randomUUID(), now = new Date().toISOString();
    try {
      await saveStartupStatus(directory, { version: 1, attemptId, launcherPid: process.pid, phase: 'launching', startedAt: now, updatedAt: now });
      await Promise.all([updateStartupStatus(directory, attemptId, { phase: 'opening-storage' }),
        saveStartupStatus(directory, { version: 1, attemptId: nextId, launcherPid: process.pid, phase: 'launching', startedAt: now, updatedAt: now })]);
      assert.equal((await readStartupStatus(directory))?.attemptId, nextId);
      await updateStartupStatus(directory, nextId, { phase: 'ready' });
      await updateStartupStatus(directory, nextId, { phase: 'failed', failure: 'storage_failure' });
      assert.equal((await readStartupStatus(directory))?.phase, 'ready');
      assert.equal(startupFailure(new Error('Storage could not be opened with the required engine and schema. PRIVATE_DETAIL')), 'storage_failure');
      assert.equal(JSON.stringify(await readStartupStatus(directory)).includes('PRIVATE_DETAIL'), false);
    } finally { await cleanup(directory); }
  });
}
