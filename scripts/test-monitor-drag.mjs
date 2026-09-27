import { _electron as electron } from 'playwright';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import assert from 'node:assert/strict';

const dataDirectory = await mkdtemp(join(tmpdir(), 'Ada monitor test '));
const env = { ...process.env, ADA_DATA_DIR: dataDirectory };
delete env.ELECTRON_RUN_AS_NODE;
let desktop;
try {
  desktop = await electron.launch({ executablePath: resolve('release/Ada/Ada.exe'), env, timeout: 30000 });
  await desktop.firstWindow();
  let page;
  const deadline = Date.now() + 30000;
  while (!(page = desktop.windows().find(view => view.url() === 'ada://app/index.html'))) {
    if (Date.now() > deadline) throw new Error('Ada main window did not load.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const readyDeadline = Date.now() + 10000;
  while (!await desktop.evaluate(({ BrowserWindow }) => {
    const owner = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    const rail = BrowserWindow.getAllWindows().find(view => view.webContents.getURL().endsWith('?navigation'));
    return owner?.isVisible() && owner.getBounds().height > 76 && rail?.isVisible();
  })) {
    if (Date.now() > readyDeadline) throw new Error('Ada did not finish opening.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const serverDeadline = Date.now() + 10000;
  while (!await access(join(dataDirectory, 'connection.json')).then(() => true).catch(() => false)) {
    if (Date.now() > serverDeadline) throw new Error('Ada test server did not start.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await new Promise(resolve => setTimeout(resolve, 150));
  const appearance = await page.evaluate(() => {
    const response = document.createElement('li'); response.className = 'ada-response';
    document.querySelector('.messages').append(response);
    const background = getComputedStyle(response).backgroundColor;
    response.remove();
    return { background, scrollbar: getComputedStyle(document.querySelector('textarea')).scrollbarColor };
  });
  assert.equal(appearance.background, 'rgb(255, 255, 255)', 'Ada replies use the requested temporary white tint');
  assert.notEqual(appearance.scrollbar, 'auto', 'The composer uses its dark scrollbar colors');
  const result = await desktop.evaluate(async ({ BrowserWindow, screen }) => {
    const owner = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
    const rail = BrowserWindow.getAllWindows().find(view => view.webContents.getURL().endsWith('?navigation'));
    const displays = screen.getAllDisplays().sort((a, b) => a.bounds.x - b.bounds.x);
    if (displays.length < 2 || displays[0].workArea.x + displays[0].workArea.width !== displays[1].workArea.x) return { skipped: true };
    const first = displays[0], second = displays[1];
    const y = Math.max(first.workArea.y, second.workArea.y) + 120;
    owner.setPosition(first.workArea.x + first.workArea.width - owner.getBounds().width - 8, y);
    const before = owner.getBounds();
    owner.setPosition(before.x + 24, y);
    await new Promise(resolve => setTimeout(resolve, 100));
    const after = owner.getBounds(), follower = rail.getBounds();
    owner.setPosition(second.workArea.x + 90, y);
    await new Promise(resolve => setTimeout(resolve, 100));
    const onSecond = owner.getBounds(), railOnSecond = rail.getBounds();
    return { skipped: false, before, after, attemptedX: before.x + 24, follower, onSecond, railOnSecond, second: second.workArea };
  });
  if (result.skipped) console.log('Monitor drag check skipped: adjacent displays are unavailable.');
  else {
    assert.equal(result.after.x, result.attemptedX, 'Ada must move past the first display edge');
    assert.equal(result.after.x - result.follower.x - result.follower.width, 12, 'The rail follows the main window');
    assert.ok(result.onSecond.x >= result.second.x, 'Ada reaches the second display');
    assert.equal(result.onSecond.x - result.railOnSecond.x - result.railOnSecond.width, 12, 'The rail remains attached on the second display');
    console.log('Ada and its rail moved across both displays.');
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  if (desktop) {
    const running = desktop;
    const exited = running.process().exitCode === null ? new Promise(resolveExit => running.process().once('exit', resolveExit)) : Promise.resolve();
    void running.evaluate(({ app, BrowserWindow }) => {
      app.quit(); app.quit();
      BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html')?.close();
    }).catch(() => {});
    const timer = setTimeout(() => running.process().kill(), 10000);
    try { await exited; } finally { clearTimeout(timer); }
  }
  try {
    const descriptor = JSON.parse(await readFile(join(dataDirectory, 'connection.json'), 'utf8'));
    if (descriptor.pid) { try { process.kill(descriptor.pid, 'SIGKILL'); } catch { /* Already stopped. */ } }
  } catch { /* Startup may have failed. */ }
  assert.equal(dirname(resolve(dataDirectory)), resolve(tmpdir()));
  assert.ok(basename(dataDirectory).startsWith('Ada monitor test '));
  await rm(dataDirectory, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
process.exit(process.exitCode ?? 0);
