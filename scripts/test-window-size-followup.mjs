import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada window sizing ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const server = createServer((req, res) => { void (async () => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const answer = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') answer({ version: 1, instanceId });
  else fixture.handle(req, res, url);
})().catch(error => { if (!res.headersSent) res.writeHead(500); res.end(JSON.stringify({ message: error.message })); }); });
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], keepOpen: true, autoHide: false, shortcut: 'Control+Alt+Shift+F9', alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop;
const launch = () => electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve(process.env.ADA_FIXTURE_ENTRY ?? 'dist/desktop/main.cjs'), '--background', '--mute-audio'], env });
try {
  desktop = await launch();
  assert.ok(process.env.ADA_CHECK_DESKTOP, 'Run this check through native-background-check.mjs to isolate window movement.');
  let page = await mainDesktopPage(desktop);
  await desktop.evaluate(async ({ app, BrowserWindow }) => {
    for (let attempt = 0; !app.listenerCount('activate') && attempt < 100; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    for (const view of BrowserWindow.getAllWindows()) view.webContents.setBackgroundThrottling(false);
    app.emit('activate');
  });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  let rail = desktop.windows().find(view => view.url().endsWith('?navigation')); assert.ok(rail);
  const mode = process.argv[2] ?? 'center';
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
    await desktop.evaluate(({ ipcMain }) => { ipcMain.removeHandler('ada:devices'); ipcMain.handle('ada:devices', () => ({ local: { id: 'fixture', name: 'Fixture PC', host: 'localhost', port: 1, role: 'client-server', version: 'fixture' }, enabled: false, listening: false, tailscale: false, knowledge: { records: 0, revisions: 0, assets: 0, assetBytes: 0, sequence: 0 }, database: null, peers: [], discovered: [], conflicts: [] })); ipcMain.removeHandler('ada:management'); ipcMain.handle('ada:management', () => ({ clientAtLogin: false, serverAtLogin: false, components: { client: true, server: true }, dataDirectory: 'Fixture', version: 'fixture', serverRunning: true })); });
  if (mode === 'headers') {
    const results = [];
    await mkdir('artifacts/window-size-followup', { recursive: true });
    for (const width of [460, 760]) {
      await desktop.evaluate(({ BrowserWindow }, width) => { const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html'); view.emit('will-resize'); view.setSize(width, 740); view.emit('resized'); }, width);
      for (const name of ['Tasks', 'Apps', 'Memory', 'Devices', 'Costs', 'Recovery', 'Settings']) {
        await rail.getByRole('button', { name, exact: true }).click();
        await page.waitForFunction(() => [...document.querySelectorAll('.view-title')].filter(element => element.checkVisibility()).length === 1);
        const title = page.locator('.view-title:visible'); await title.waitFor();
        const value = await title.evaluate(element => {
          const style = getComputedStyle(element), icon = element.querySelector('svg'), box = element.getBoundingClientRect(), panel = element.closest('.destination-panel, .model-panel').getBoundingClientRect();
          return { name: element.textContent, size: style.fontSize, weight: style.fontWeight, line: style.lineHeight, family: style.fontFamily, iconWidth: icon.getBoundingClientRect().width, icon: icon.querySelector('path').getAttribute('d'), top: box.top - panel.top, left: box.left - panel.left };
        });
        const navIcon = await rail.getByRole('button', { name, exact: true }).locator('svg path').getAttribute('d');
        assert.equal(value.size, '16px'); assert.equal(value.weight, '600'); assert.equal(value.line, '24px'); assert.equal(value.iconWidth, 19); assert.equal(value.icon, navIcon);
        assert.ok(Math.abs(value.top - 27) <= 1, JSON.stringify(value)); assert.equal(value.left, 24);
        await page.screenshot({ path: `artifacts/window-size-followup/header-${width}-${name.toLowerCase()}.png`, animations: 'disabled' });
        results.push({ width, ...value });
      }
    }
    console.log(JSON.stringify({ headers: results }));
  } else if (mode === 'stable' || mode === 'fit-stable') {
    const fitting = mode === 'fit-stable';
    await page.evaluate(fitting => window.ada.setDisplaySettings({ windowSize: fitting ? 70 : 100, interfaceScale: 100, fitToContent: fitting }, true), fitting);
    await desktop.evaluate(({ BrowserWindow, screen }) => { const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html'), area = screen.getDisplayMatching(view.getBounds()).workArea, bounds = view.getBounds(); view.setPosition(Math.round(area.x + (area.width - bounds.width) / 2), Math.round(area.y + (area.height - bounds.height) / 2)); globalThis.resizeFrames = []; view.on('resize', () => globalThis.resizeFrames.push(view.getBounds())); });
    await page.getByRole('tab', { name: 'Display', exact: true }).click();
    await page.getByRole('button', { name: /Adjust window size/ }).click();
    await page.emulateMedia({ reducedMotion: 'no-preference' }); await page.waitForTimeout(350);
    const button = page.getByRole('button', { name: 'Increase window size', exact: true });
    const bounds = () => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds());
    const box = await button.boundingBox(), before = await bounds(), point = { x: before.x + box.x + box.width / 2, y: before.y + box.y + box.height / 2 };
    const steps = fitting ? [80, 90, 100, 110, 120, 130] : [110, 120, 130];
    for (const expected of steps) {
      const current = await bounds(); await page.mouse.click(point.x - current.x, point.y - current.y);
      await page.waitForFunction(async expected => (await window.ada.displaySettings()).windowSize === expected, expected);
      await page.waitForTimeout(850);
      const currentBounds = await bounds(), next = await button.boundingBox();
      assert.ok(Math.abs(currentBounds.x + next.x + next.width / 2 - point.x) <= 1 && Math.abs(currentBounds.y + next.y + next.height / 2 - point.y) <= 1, JSON.stringify({ point, currentBounds, next }));
    }
    const frames = await desktop.evaluate(() => globalThis.resizeFrames); assert.ok(frames.some(value => value.width > 680 && value.width < 748), 'Window sizing needs intermediate spring frames.');
    await mkdir('artifacts/window-size-followup', { recursive: true }); await page.screenshot({ path: 'artifacts/window-size-followup/centered-size-controls.png', animations: 'disabled' });
    if (fitting) {
      await page.getByRole('button', { name: 'Close window size', exact: true }).click();
      await page.waitForTimeout(300); assert.ok((await bounds()).height < 806);
      await page.getByRole('tab', { name: 'General', exact: true }).click();
      await page.waitForFunction(() => innerHeight === 806);
      assert.equal(await page.evaluate(async () => (await window.ada.displaySettings()).fitToContent), true);
    }
    console.log(JSON.stringify({ stationaryClicks: steps.length, springFrames: frames.length, fitToContent: fitting }));
  } else   if (mode === 'devices') {
    await page.getByRole('tab', { name: 'Sound', exact: true }).click();
    await rail.getByRole('button', { name: 'Devices', exact: true }).click();
    await page.getByRole('button', { name: 'Open model settings', exact: true }).click();
    assert.equal(await page.getByRole('tab', { name: 'AI providers', exact: true }).getAttribute('aria-selected'), 'true');
  } else {
    const bounds = () => desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').getBounds());
    await page.evaluate(fitToContent => window.ada.setDisplaySettings({ windowSize: 100, interfaceScale: 100, fitToContent }), mode === 'height');
    await page.waitForTimeout(1000);
    await desktop.evaluate(({ BrowserWindow, screen }) => { const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html'), area = screen.getDisplayMatching(view.getBounds()).workArea, bounds = view.getBounds(); view.setPosition(Math.round(area.x + (area.width - bounds.width) / 2), Math.round(area.y + (area.height - bounds.height) / 2)); });
    const before = await bounds();
    await page.evaluate(fitToContent => window.ada.setDisplaySettings({ windowSize: 110, interfaceScale: 100, fitToContent }), mode === 'height');
    await page.waitForTimeout(1000); const after = await bounds();
    if (mode === 'height') assert.ok(after.height > before.height + 30, JSON.stringify({ before, after }));
    else assert.ok(Math.abs(before.y + before.height / 2 - after.y - after.height / 2) <= 1, JSON.stringify({ before, after }));
  }
  console.log(JSON.stringify({ mode, passed: true }));
} finally {
  await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
