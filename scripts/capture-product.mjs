import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'ada-product-preview-')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const server = createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/v1/health') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ version: 1, instanceId })); }
  else fixture.handle(req, res, url);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], shortcut: 'Control+Alt+Shift+F9', autoHide: false, alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath };
delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY;
let desktop;
try {
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--mute-audio'], env });
  await backgroundDesktop(desktop);
  const page = await mainDesktopPage(desktop);
  page.setDefaultTimeout(15000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await page.evaluate(() => window.ada.setKeepOpen(true));
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 1200; canvas.height = 510;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#101313'; ctx.fillRect(0, 0, 1200, 510);
    ctx.fillStyle = '#edf3f2'; ctx.font = '600 38px Segoe UI'; ctx.fillText('Before publishing', 54, 76);
    const entries = [['01', 'Build', 'Create the installer', 'Keep the previous version'], ['02', 'Check', 'Start the installed app', 'Verify replies and files'], ['03', 'Publish', 'Attach the new release', 'Keep a rollback path']];
    entries.forEach(([number, title, first, second], index) => {
      const x = 54 + index * 370; ctx.fillStyle = '#191f1e'; ctx.beginPath(); ctx.roundRect(x, 124, 350, 288, 20); ctx.fill();
      ctx.fillStyle = '#b6e0da'; ctx.font = '600 25px Segoe UI'; ctx.fillText(number, x + 26, 174);
      ctx.fillStyle = '#f0f5f4'; ctx.font = '600 30px Segoe UI'; ctx.fillText(title, x + 26, 232);
      ctx.fillStyle = '#b8c3c0'; ctx.font = '22px Segoe UI'; ctx.fillText(first, x + 26, 290); ctx.fillText(second, x + 26, 330);
    });
    return canvas.toDataURL('image/png').split(',')[1];
  });
  fixture.setImage(Buffer.from(data, 'base64'));
  await page.waitForFunction(() => document.querySelector('.delivered-file img')?.naturalWidth === 1200);
  const resize = async () => {
    await desktop.evaluate(({ BrowserWindow, screen }) => {
      const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
      const area = screen.getDisplayMatching(view.getBounds()).workArea;
      view.emit('will-resize'); view.setBounds({ x: Math.round(area.x + (area.width - 800) / 2), y: Math.round(area.y + (area.height - 740) / 2), width: 800, height: 740 }); view.emit('resized');
    });
    await page.waitForTimeout(500);
  };
  await resize(); await mkdir('docs/images', { recursive: true });
  await page.locator('.connection-progress').waitFor({ state: 'hidden' });
  await page.locator('.conversation').evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: 'docs/images/client.png' });
  const rail = desktop.windows().find(page => page.url().endsWith('?navigation')); assert.ok(rail);
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.locator('.task-row[data-status=running] .task-title').first().click();
  const dialog = page.getByRole('dialog', { name: 'Task thread', exact: true });
  await dialog.getByText('Startup passed. The desktop is using the expected version. I am checking the reply and file preview next.', { exact: true }).waitFor();
  await resize();
  assert.equal(await dialog.getByText('node scripts/test-login-startup.mjs', { exact: true }).count(), 1, 'A recorded execution replaces its matching proposed row.');
  await dialog.getByRole('button', { name: 'Thinking', exact: true }).last().click();
  await page.waitForTimeout(200); await dialog.locator('.task-thread-reader').evaluate(element => { element.scrollTop = 0; });
  await page.screenshot({ path: 'docs/images/task-thread.png' });
  console.log('Captured current fake-data client and task thread at 800 x 740. No owner history or model calls.');
} finally {
  for (const client of fixture.clients) client.end();
  await desktop?.close(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory).startsWith(resolve(tmpdir()) + '\\'), true);
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
