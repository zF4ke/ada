import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { _electron as electron } from 'playwright-core';

assert.ok(process.env.ADA_TEST_PACKAGE, 'Choose the packaged build with ADA_TEST_PACKAGE.');
const executable = resolve(process.env.ADA_TEST_PACKAGE, 'Ada.exe');
const root = await mkdtemp(join(tmpdir(), 'Ada login native '));
const children = [];
const launchDiagnostics = [];
const homes = [];
const desktops = [];
const beganAt = performance.now();
const timings = {};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const allowed = new Set(['systemroot', 'windir', 'systemdrive', 'comspec', 'path', 'pathext', 'temp', 'tmp', 'userprofile', 'appdata', 'localappdata']);
const environment = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase())));
async function home(name, paused = false) {
  const directory = join(root, name); homes.push(directory);
  await mkdir(join(directory, 'desktop'), { recursive: true });
  await writeFile(join(directory, 'installation.json'), JSON.stringify({ version: 1, components: { client: true, server: true }, startup: { clientAtLogin: true, serverAtLogin: true }, serverPaused: paused }));
  await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], shortcut: 'Control+Alt+Shift+F19' }));
  return directory;
}
function launch(directory, args) {
  const child = spawn(executable, args, { env: { ...environment, ADA_DATA_DIR: directory }, detached: true, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
  const diagnostic = { role: args[0], text: '' }; launchDiagnostics.push(diagnostic);
  child.stderr.on('data', chunk => { if (diagnostic.text.length < 4096) diagnostic.text += chunk; });
  children.push(child); return child;
}
async function exited(child, expected, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (child.exitCode === null && Date.now() < deadline) await sleep(50);
  assert.equal(child.exitCode, expected, 'The headless login launcher must finish without a modal window.');
}
async function healthy(directory) {
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    try {
      const connection = JSON.parse(await readFile(join(directory, 'connection.json'), 'utf8'));
      const response = await fetch(`http://127.0.0.1:${connection.port}/v1/health`, { headers: { Authorization: `Bearer ${connection.token}` }, signal: AbortSignal.timeout(500) });
      if (response.ok && (await response.json()).instanceId === connection.instanceId) return connection;
    } catch { /* Cold startup has not published verified readiness yet. */ }
    await sleep(100);
  }
  assert.fail('The login command did not start a healthy coordinator.');
}
async function status(directory) { return JSON.parse(await readFile(join(directory, 'server-startup.json'), 'utf8')); }
async function backgroundClient(directory) {
  const desktop = await electron.launch({ executablePath: executable, args: ['--background'], env: { ...environment, ADA_DATA_DIR: directory }, timeout: 20_000 });
  desktops.push(desktop);
  await desktop.firstWindow();
  const deadline = Date.now() + 10_000;
  while (!desktop.windows().some(page => page.url() === 'ada://app/index.html')) {
    assert.ok(Date.now() < deadline, 'The background client must load its main interface.');
    await sleep(50);
  }
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  await page.waitForFunction(() => Boolean(window.ada?.state), undefined, { timeout: 10_000 });
  await page.waitForFunction(async () => Boolean((await window.ada.state()).error), undefined, { timeout: 10_000 });
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some(window => window.isVisible())), false, 'A recoverable background login failure must keep every window hidden.');
  await readFile(join(directory, 'desktop/runtime-status.json'));
  await desktop.close(); desktops.pop();
}
try {
  const cold = await home('cold');
  const initial = launch(cold, ['--ada-server-start']);
  const connection = await healthy(cold); await exited(initial, 0);
  const first = await status(cold);
  assert.equal(first.phase, 'ready'); assert.ok(first.serverPid);
  const again = launch(cold, ['--ada-server-start']); await exited(again, 0);
  assert.equal((await healthy(cold)).instanceId, connection.instanceId);
  assert.equal((await status(cold)).attemptId, first.attemptId);
  timings.coldAndWarmMs = Math.round(performance.now() - beganAt);

  const concurrent = await home('concurrent');
  const client = launch(concurrent, ['--background']);
  const server = launch(concurrent, ['--ada-server-start']);
  await healthy(concurrent); await exited(server, 0);
  assert.equal((await status(concurrent)).phase, 'ready');
  assert.equal(client.exitCode, null, 'The background client stays available while the server launcher exits.');
  client.kill();
  timings.concurrentReadyMs = Math.round(performance.now() - beganAt) - timings.coldAndWarmMs;

  const paused = await home('paused', true);
  await exited(launch(paused, ['--ada-server-start']), 0);
  await assert.rejects(readFile(join(paused, 'ada.sqlite')), { code: 'ENOENT' });
  timings.pausedCheckedAtMs = Math.round(performance.now() - beganAt);
  await backgroundClient(paused);
  await assert.rejects(readFile(join(paused, 'ada.sqlite')), { code: 'ENOENT' });

  const uninstalled = await home('uninstalled');
  await writeFile(join(uninstalled, 'installation.json'), JSON.stringify({ version: 1, components: { client: true, server: false }, startup: { clientAtLogin: true, serverAtLogin: false } }));
  await exited(launch(uninstalled, ['--ada-server-start']), 0);
  await backgroundClient(uninstalled);
  await assert.rejects(readFile(join(uninstalled, 'ada.sqlite')), { code: 'ENOENT' });
  timings.uninstalledCheckedAtMs = Math.round(performance.now() - beganAt);

  const failed = await home('failed');
  await writeFile(join(failed, 'ada.sqlite'), 'invalid fixture database');
  await exited(launch(failed, ['--ada-server-start']), 1);
  const failure = await status(failed);
  assert.equal(failure.phase, 'failed'); assert.equal(failure.failure, 'storage_failure');
  assert.equal('message' in failure, false, 'Retained status cannot expose provider messages or owner content.');
  await backgroundClient(failed);
  assert.equal(await readFile(join(failed, 'ada.sqlite'), 'utf8'), 'invalid fixture database');
  timings.completedAtMs = Math.round(performance.now() - beganAt);
  console.log(JSON.stringify({ timings }));
  console.log('Packaged cold/warm and concurrent login passed; paused, uninstalled and invalid-storage homes keep background clients hidden and retain their data.');
} catch (error) {
  console.log(JSON.stringify({ launchOutcomes: launchDiagnostics.map(value => ({ role: value.role, signals: value.text.match(/ENOENT|ECONNREFUSED|ECONNRESET|EADDRINUSE|startup ownership|storage engine|stopped making progress/g) ?? [] })) }));
  throw error;
} finally {
  for (const desktop of desktops) await desktop.close().catch(() => {});
  for (const child of children) if (child.exitCode === null) child.kill();
  for (const directory of homes) {
    try {
      const connection = JSON.parse(await readFile(join(directory, 'connection.json'), 'utf8'));
      await fetch(`http://127.0.0.1:${connection.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(3000) });
    } catch { /* Failed or paused fixtures have no coordinator. */ }
  }
  await sleep(200);
  assert.equal(dirname(root), tmpdir());
  await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
