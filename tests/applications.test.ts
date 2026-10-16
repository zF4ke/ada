import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { applicationRequest, launchApplication } from '../apps/server/src/work/applications.ts';

test('desktop launch preserves literal arguments and cancellation prevents dispatch', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada application launch ')), executable = join(directory, 'Player.exe');
  try {
    await writeFile(executable, 'disposable executable identity fixture');
    const request = { executable, arguments: ['C:\\Music folder\\track (master).wav', 'literal & value', '"literal quote"'] };
    let received: unknown;
    const result = await launchApplication(request, new AbortController().signal, async () => true, async value => { received = value; return 42; });
    assert.deepEqual(received, { ...request, cwd: directory }); assert.equal(result.pid, 42); assert.equal(result.goalVerified, false);
    await assert.rejects(launchApplication(request, new AbortController().signal, async () => false, async () => { assert.fail('Cancelled application must not start.'); }), /Stopped/);
    const abort = new AbortController();
    await assert.rejects(launchApplication(request, abort.signal, async () => { abort.abort(); return true; }, async () => { assert.fail('Stop raced dispatch.'); }));
    for (const name of ['cmd.exe', 'powershell.exe', 'node.exe', 'ollama.exe']) assert.throws(() => applicationRequest({ executable: join(directory, name), arguments: [] }), /owned command/);
    assert.throws(() => applicationRequest({ executable, arguments: 'a shell command' }), /structured arguments/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('desktop launch returns while its disposable GUI executable remains running', { skip: process.platform !== 'win32', timeout: 15000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada persistent application ')), executable = join(directory, 'AdaDisposablePlayer.exe'), source = join(directory, 'player.cs');
  let pid: number | undefined;
  try {
    await writeFile(source, 'class DisposablePlayer { static void Main() { System.Threading.Thread.Sleep(10000); } }');
    await promisify(execFile)(join(process.env.SystemRoot!, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/target:winexe', `/out:${executable}`, source], { windowsHide: true });
    const started = performance.now(), result = await launchApplication({ executable, arguments: [] }, new AbortController().signal, async () => true);
    pid = result.pid; assert.ok(pid); assert.ok(performance.now() - started < 2000, 'Opening an app must not wait for its window or playback to close.');
    assert.doesNotThrow(() => process.kill(pid!, 0)); assert.equal(result.lifetime, 'independent-desktop-application');
  } finally { if (pid) { try { process.kill(pid); } catch {} } await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
