import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { WindowsProcess, type ProcessOutcome } from '../apps/server/src/work/process.ts';
import { ShellSessions } from '../apps/server/src/work/shell-sessions.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada shell sessions '));
  const processAdapter = new WindowsProcess(resolve('dist/server/AdaJob.exe')), sessions = new ShellSessions(processAdapter), task = randomUUID();
  return { directory, task, processAdapter, sessions,
    request: (script: string) => ({ attempt: randomUUID(), executable: process.execPath, arguments: ['-e', script], cwd: directory }),
    async close() { await sessions.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada shell sessions ')); await rm(directory, { recursive: true, force: true }); } };
}

test('empty short polls wait for terminal evidence instead of sending another empty model turn', async () => {
  const outcome: ProcessOutcome = { outcome: 'exited', started: true, released: true, exitCode: 0,
    stdout: 'finished', stderr: '', outputBytes: 8, truncated: false };
  const sessions = new ShellSessions({ start() {
    const done = new Promise<ProcessOutcome>(resolve => setTimeout(() => resolve(outcome), 100));
    return { ready: Promise.resolve(), done, snapshot: () => ({ ...outcome, released: false, stdout: '' }), write() {}, cancel() {} };
  } });
  const task = randomUUID(), request = { attempt: randomUUID(), executable: process.execPath, arguments: [], cwd: resolve('.') };
  try {
    await sessions.start(task, request, async () => true, { yieldTimeMs: 0 });
    const result = await sessions.write(task, request.attempt, '', { yieldTimeMs: 1 });
    assert.equal(result.session.state, 'exited');
    assert.equal(result.stdout, 'finished');
    assert.equal(result.released, true);
  } finally { await sessions.close(); }
});

test('native shell yields an owned job, accepts input and reports terminal proof with incremental output', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const request = f.request("process.stdout.write('ready\\n'); process.stdin.setEncoding('utf8'); process.stdin.once('data', data => { process.stdout.write('received '+data); process.exit(0); });");
    const initial = await f.sessions.start(f.task, request, async () => true, { yieldTimeMs: 100 });
    assert.equal(initial.session.state, 'running'); assert.equal(initial.released, false); assert.equal(initial.started, true);
    assert.equal(await f.processAdapter.probeReleased(request.attempt), false);
    assert.equal(f.sessions.hasTask(f.task), true);
    assert.deepEqual(f.sessions.taskIds(), [f.task]);
    await assert.rejects(f.sessions.write(randomUUID(), request.attempt, 'bad', { yieldTimeMs: 0 }), /unavailable/);
    const final = await f.sessions.write(f.task, request.attempt, 'café 日本語\n', { yieldTimeMs: 10000 });
    assert.equal(final.session.state, 'exited'); assert.equal(final.released, true); assert.equal(final.exitCode, 0);
    assert.match(initial.stdout + final.stdout, /ready\nreceived café 日本語\n/);
    assert.equal((await f.sessions.write(f.task, request.attempt, '', { yieldTimeMs: 0 })).stdout, '');
    assert.equal((await f.sessions.terminal(f.task, request.attempt)).stdout, initial.stdout + final.stdout);
    assert.equal(await f.processAdapter.probeReleased(request.attempt), true);
    assert.equal(f.sessions.hasTask(f.task), false);
  } finally { await f.close(); }
});

test('task cancellation after yielding terminates the entire owned process tree', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const marker = join(f.directory, 'escaped.txt');
    const request = f.request("require('node:child_process').spawn(process.execPath,['-e',\"setTimeout(()=>require('node:fs').writeFileSync('escaped.txt','bad'),800)\"],{stdio:'ignore'}); setInterval(()=>{},1000);");
    assert.equal((await f.sessions.start(f.task, request, async () => true, { yieldTimeMs: 100 })).session.state, 'running');
    await f.sessions.cancelTask(f.task);
    const final = await f.sessions.terminal(f.task, request.attempt);
    assert.equal(final.session.state, 'cancelled'); assert.equal(final.released, true);
    await new Promise(resolve => setTimeout(resolve, 900));
    assert.equal(await access(marker).then(() => true, () => false), false);
  } finally { await f.close(); }
});

test('poll abort cancels a yielded shell and prevents further input', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const request = f.request('setInterval(()=>{},1000);');
    await f.sessions.start(f.task, request, async () => true, { yieldTimeMs: 0 });
    const abort = new AbortController(); abort.abort();
    const final = await f.sessions.write(f.task, request.attempt, '', { yieldTimeMs: 10000, signal: abort.signal });
    assert.equal(final.session.state, 'cancelled'); assert.equal(final.released, true);
    await assert.rejects(f.sessions.write(f.task, request.attempt, 'bad'), /unavailable/);
  } finally { await f.close(); }
});

test('lost helper proof remains uncertain and invalid options do not launch effects', async () => {
  let launches = 0;
  const outcome: ProcessOutcome = { outcome: 'uncertain', started: true, released: false, exitCode: null, stdout: 'partial', stderr: '', outputBytes: 7, truncated: false };
  const sessions = new ShellSessions({ start() { launches++; return { ready: Promise.resolve(), done: Promise.resolve(outcome), snapshot: () => outcome, cancel() {}, write() {} }; } });
  const request = { attempt: randomUUID(), executable: process.execPath, arguments: [], cwd: resolve('.') }, task = randomUUID();
  await assert.rejects(sessions.start(task, request, async () => true, { yieldTimeMs: -1 }), /yield/);
  assert.equal(launches, 0);
  const result = await sessions.start(task, request, async () => true, { yieldTimeMs: 0 });
  assert.equal(result.session.state, 'uncertain'); assert.equal(result.released, false);
  await assert.rejects(sessions.start(task, request, async () => true), /launched/);
  await sessions.close();
});

test('terminal output can be drained in bounded chunks before session retention expires', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const request = f.request("process.stdout.write('x'.repeat(40000));");
    let result = await f.sessions.start(f.task, request, async () => true, { yieldTimeMs: 10000 }), output = result.stdout;
    assert.equal(result.session.state, 'exited'); assert.equal(result.hasMoreOutput, true);
    while (result.hasMoreOutput) { result = await f.sessions.write(f.task, request.attempt, '', { yieldTimeMs: 0 }); output += result.stdout; }
    assert.equal(output, 'x'.repeat(40000));
    assert.equal((await f.sessions.terminal(f.task, request.attempt)).stdout, output);
    f.sessions.retain(new Set([f.task]));
    assert.equal((await f.sessions.terminal(f.task, request.attempt)).released, true);
    f.sessions.retain(new Set());
    await assert.rejects(f.sessions.terminal(f.task, request.attempt), /unavailable/);
  } finally { await f.close(); }
});

test('individual cancel and cancelAll drain jobs without making the registry unusable', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const first = f.request('setInterval(()=>{},1000);');
    await f.sessions.start(f.task, first, async () => true, { yieldTimeMs: 0 });
    f.sessions.retain(new Set());
    assert.equal(f.sessions.hasTask(f.task), true);
    assert.equal((await f.sessions.cancel(f.task, first.attempt)).session.state, 'cancelled');
    const second = f.request('setInterval(()=>{},1000);');
    await f.sessions.start(f.task, second, async () => true, { yieldTimeMs: 0 });
    await f.sessions.cancelAll();
    assert.equal((await f.sessions.terminal(f.task, second.attempt)).released, true);
    const third = await f.sessions.start(f.task, f.request("process.stdout.write('still available');"), async () => true, { yieldTimeMs: 10000 });
    assert.equal(third.stdout, 'still available'); assert.equal(third.released, true);
  } finally { await f.close(); }
});

test('an already aborted control never writes input before cancelling its session', async () => {
  let writes = 0;
  const snapshot: ProcessOutcome = { outcome: 'uncertain', started: true, released: false, exitCode: null, stdout: '', stderr: '', outputBytes: 0, truncated: false };
  const sessions = new ShellSessions({ start(_request, signal) {
    const done = new Promise<ProcessOutcome>(resolve => signal.addEventListener('abort', () => resolve({ ...snapshot, outcome: 'cancelled', released: true }), { once: true }));
    return { ready: Promise.resolve(), done, snapshot: () => snapshot, write() { writes++; }, cancel() {} };
  } });
  const request = { attempt: randomUUID(), executable: process.execPath, arguments: [], cwd: resolve('.') }, task = randomUUID();
  await sessions.start(task, request, async () => true, { yieldTimeMs: 0 });
  const abort = new AbortController(); abort.abort();
  assert.equal((await sessions.write(task, request.attempt, 'unsafe input', { signal: abort.signal, yieldTimeMs: 1000 })).session.state, 'cancelled');
  assert.equal(writes, 0);
  await sessions.close();
});
