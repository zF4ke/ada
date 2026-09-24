import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';

const dataDirectory = await mkdtemp(join(tmpdir(), 'Ada desktop café '));
const screenshotDirectory = resolve('tmp/desktop');
await mkdir(screenshotDirectory, { recursive: true });
const executablePath = resolve('release/Ada/Ada.exe');
const env = { ...process.env, ADA_DATA_DIR: dataDirectory };
delete env.ELECTRON_RUN_AS_NODE;
let desktop;
let lastServerPid;
const descriptor = async () => JSON.parse(await readFile(join(dataDirectory, 'connection.json'), 'utf8'));
const launch = () => electron.launch({ executablePath, env, timeout: 30_000 });
async function closeDesktop() {
  if (!desktop) return;
  const running = desktop;
  desktop = undefined;
  // Observe actual process exit; the application intentionally keeps a detached server.
  const exited = new Promise(resolveExit => running.process().once('exit', resolveExit));
  const heldOpen = await running.evaluate(({ app, BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows()[0];
    app.quit();
    app.quit();
    view.close();
    return !view.isDestroyed();
  });
  assert.equal(heldOpen, true, 'Repeated quit/close must wait for pending persistence');
  let forced = false;
  const timer = setTimeout(() => { forced = true; running.process().kill(); }, 10_000);
  try { await exited; } finally { clearTimeout(timer); }
  assert.equal(forced, false, 'Desktop must exit without forced termination');
}
async function until(predicate) {
  const deadline = Date.now() + 30_000;
  while (!(await predicate())) {
    if (Date.now() > deadline) throw new Error('Desktop state did not arrive.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
async function connectPage() {
  const page = await desktop.firstWindow();
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  assert.equal(await page.evaluate(async () => (await window.ada.state()).connection), 'connected');
  lastServerPid = (await descriptor()).pid;
  return page;
}
try {
  desktop = await launch();
  let page = await connectPage();
  assert.equal(await page.evaluate(() => typeof require), 'undefined');
  assert.equal(await page.evaluate(async () => 'token' in await window.ada.state()), false);
  await page.screenshot({ path: join(screenshotDirectory, 'empty.png') });
  await page.getByLabel('Message', { exact: true }).fill('A note that survives reopening. Café 日本語.');
  await page.getByText('Draft saved', { exact: true }).waitFor();
  await page.reload();
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'A note that survives reopening. Café 日本語.');
  await page.getByRole('button', { name: 'Save', exact: false }).click();
  await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.messages.length === 1));
  await page.getByLabel('Message', { exact: true }).fill('This unfinished draft stays with me.');
  await page.getByText('Draft saved', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Hide Ada' }).click();
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible()), false);
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].show());
  await page.screenshot({ path: join(screenshotDirectory, 'conversation.png') });
  const firstConnection = await descriptor();
  console.log('Capture, draft reload, and dismissal passed. Closing desktop.');
  await closeDesktop();
  console.log('Desktop exited; checking detached server.');
  const health = await fetch(`http://127.0.0.1:${firstConnection.port}/v1/health`, { headers: { Authorization: `Bearer ${firstConnection.token}` }, signal: AbortSignal.timeout(5000) });
  assert.equal(health.status, 200, 'Server outlives the desktop');
  desktop = await launch(); page = await connectPage();
  assert.equal((await descriptor()).pid, firstConnection.pid, 'Reopening reuses the coordinator');
  assert.equal(await page.getByLabel('Message', { exact: true }).inputValue(), 'This unfinished draft stays with me.');
  assert.equal(await page.evaluate(async () => (await window.ada.state()).snapshot.messages.length), 1);
  process.kill(firstConnection.pid);
  await until(() => page.evaluate(async () => (await window.ada.state()).connection !== 'connected'));
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  const restarted = await descriptor(); lastServerPid = restarted.pid;
  assert.notEqual(restarted.instanceId, firstConnection.instanceId);
  assert.equal(await page.evaluate(async () => (await window.ada.state()).snapshot.messages.length), 1);
  await page.getByRole('button', { name: 'Save', exact: false }).click();
  await until(() => page.evaluate(async () => (await window.ada.state()).snapshot.messages.length === 2));
  await page.screenshot({ path: join(screenshotDirectory, 'recovered.png') });
  console.log('Packaged Windows checks passed: native loading, capture, draft reload, dismissal, desktop relaunch, detached server, server crash recovery, isolated renderer.');
} finally {
  await closeDesktop();
  try { lastServerPid = (await descriptor()).pid; } catch { /* Startup may have failed. */ }
  if (lastServerPid) { try { process.kill(lastServerPid); } catch { /* Already stopped. */ } }
  assert.equal(dirname(resolve(dataDirectory)), resolve(tmpdir()));
  assert.ok(basename(dataDirectory).startsWith('Ada desktop café '));
  await rm(dataDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
