import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

await requireDesktopEntry();
const background = process.argv[process.argv.indexOf('--background') + 1];
assert.ok(process.argv.includes('--background') && background, 'Supply the owner-approved desktop reference with --background.');
const reference = (await readFile(background)).toString('base64');
const directory = await mkdtemp(join(tmpdir(), 'Ada README ')), fixture = productPreviewFixture();
const original = { tasks: fixture.snapshot.tasks, messages: structuredClone(fixture.snapshot.messages), handling: structuredClone(fixture.snapshot.handling) };
const message = fixture.snapshot.messages[0];
message.content = 'Compare a weekend in Porto for two. Let me adjust the nights and hotel budget.';
fixture.snapshot.tasks = [];
const stay = { op: 'multiply', args: [{ get: 'nights' }, { get: 'nightly' }] };
const total = { op: 'add', args: [stay, 180, 240] };
fixture.snapshot.handling[0].taskIds = [];
fixture.snapshot.handling[0].consequences = [{ kind: 'reply', text: 'Here is a starting budget for two. Travel and food are estimates; adjust the stay to compare the total.', span: { start: 0, end: message.content.length, quote: message.content }, view: {
  version: 1, state: { nights: 2, nightly: 110 }, nodes: [
    { kind: 'group', layout: 'row', children: [
      { kind: 'number', key: 'nights', label: 'Nights', min: 1, max: 14, step: 1 },
      { kind: 'number', key: 'nightly', label: 'Hotel per night (€)', min: 0, max: 1000, step: 10 },
    ] },
    { kind: 'group', layout: 'row', children: [
      { kind: 'metric', label: 'Trip total', value: total, format: 'number', unit: '€' },
      { kind: 'metric', label: 'Per person', value: { op: 'divide', args: [total, 2] }, format: 'number', unit: '€' },
    ] },
    { kind: 'chart', variant: 'bar', points: [{ label: 'Stay', value: stay }, { label: 'Travel', value: 180 }, { label: 'Food & activities', value: 240 }] },
  ],
} }];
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
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], shortcut: 'Control+Alt+Shift+F9', autoHide: false, display: { windowSize: 100, interfaceScale: 100, fitToContent: false }, alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY;
let desktop;
try {
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--mute-audio'], env });
  await backgroundDesktop(desktop);
  const page = await mainDesktopPage(desktop); page.setDefaultTimeout(15000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await page.evaluate(() => window.ada.setKeepOpen(true));
  await page.getByText('Trip total', { exact: true }).waitFor();
  const resize = async (height = 700) => {
    await desktop.evaluate(({ BrowserWindow }, height) => { const w = BrowserWindow.getAllWindows().find(w => w.webContents.getURL() === 'ada://app/index.html'); w.emit('will-resize'); w.setBounds({ x: -30000, y: 0, width: 790, height }); w.emit('resized'); }, height);
    await page.waitForTimeout(400);
  };
  await resize(); await page.locator('.connection-progress').waitFor({ state: 'hidden' });
  await page.getByRole('spinbutton', { name: 'Nights', exact: true }).fill('3');
  await page.getByRole('spinbutton', { name: 'Nights', exact: true }).blur();
  await page.getByText('750', { exact: false }).waitFor();
  await page.locator('.conversation').evaluate(element => { element.scrollTop = 0; });
  await page.waitForTimeout(150);
  for (const label of ['Stay', 'Travel', 'Food & activities']) {
    const bounds = await page.getByRole('img', { name: /^Bar chart:/ }).getByText(label, { exact: true }).boundingBox();
    assert.ok(bounds && bounds.y > 0 && bounds.y + bounds.height < await page.evaluate(() => innerHeight), `Chart label ${label} must remain inside the capture.`);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  const rail = desktop.windows().find(p => p.url().endsWith('?navigation')); assert.ok(rail);
  await mkdir('docs/images', { recursive: true });
  const compose = async (path, height) => {
    const appImage = (await page.screenshot()).toString('base64'), railImage = (await rail.screenshot()).toString('base64');
    const host = await desktop.evaluate(({ BrowserWindow }, height) => { const w = new BrowserWindow({ x: -30000, y: 0, width: 1040, height, show: false, frame: false, webPreferences: { backgroundThrottling: false } }); w.webContents.loadURL('about:blank'); w.showInactive(); return w.id; }, height);
    const canvas = await mainDesktopPage(desktop, 'about:blank');
    // The crop excludes the reference's app and sidebar. Only its forest remains.
    await canvas.setContent(`<style>*{box-sizing:border-box}html,body{margin:0;width:1040px;height:${height}px;overflow:hidden;background:#172f3a}.crop{position:absolute;inset:0;overflow:hidden}.forest{position:absolute;width:${1052 * height / 422}px;height:${667 * height / 422}px;max-width:none;left:${-180 * height / 422}px;top:${-245 * height / 422}px;}.shade{position:absolute;inset:0;background:transparent}.group{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;align-items:flex-start;gap:12px}.window{position:relative;background:#0a0a0a;border:1px solid #ffffff24;border-radius:12px;overflow:hidden;box-shadow:0 10px 28px #0007}.rail{position:relative;border:1px solid #ffffff24;border-radius:12px;overflow:hidden;box-shadow:0 16px 32px #0008}img{display:block;width:auto;max-width:none}</style><div class="crop"><img class="forest" src="data:image/png;base64,${reference}"></div><div class="shade"></div><div class="group"><div class="rail"><img src="data:image/png;base64,${railImage}"></div><div class="window"><img src="data:image/png;base64,${appImage}"></div></div>`);
    await canvas.evaluate(() => Promise.all([...document.images].map(image => image.decode())));
    const composition = await canvas.evaluate(() => { const r=document.querySelector('.group').getBoundingClientRect(); return { centerX:r.x+r.width/2,centerY:r.y+r.height/2,filter:getComputedStyle(document.querySelector('.forest')).filter }; }); assert.equal(composition.centerX,520); assert.equal(composition.centerY,height/2); assert.equal(composition.filter,'none');
    const geometry = await canvas.evaluate(() => [...document.querySelectorAll('.group img')].map(image => ({ natural: image.naturalWidth, rendered: image.getBoundingClientRect().width }))); for (const item of geometry) assert.equal(item.rendered, item.natural, 'Foreground screenshots must retain their native pixel width.');
    await canvas.screenshot({ path });
    await desktop.evaluate(({ BrowserWindow }, id) => BrowserWindow.fromId(id)?.destroy(), host);
  };
  await compose('docs/images/client.png', 840);
  Object.assign(fixture.snapshot, original);
  for (const task of original.tasks) for (const client of fixture.clients) client.write(`data: ${JSON.stringify({ kind: 'task.changed', sequence: ++fixture.snapshot.sequence, task })}\n\n`);
  await page.reload(); await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await page.locator('.task-row[data-status=running] .task-title').first().click();
  const dialog = page.getByRole('dialog', { name: 'Task thread', exact: true });
  await dialog.getByText('Startup passed. The desktop is using the expected version. I am checking the reply and file preview next.', { exact: true }).waitFor();
  await resize(580); await compose('docs/images/task-thread.png', 720);
  console.log(JSON.stringify({ screenshots: ['docs/images/client.png', 'docs/images/task-thread.png'], width: 1040, noBackgroundFilter: true, realRenderer: true, interactiveTotalAfterEdit: 750, exampleDataOnly: true }));
} finally {
  for (const client of fixture.clients) client.end();
  await desktop?.close(); await new Promise(done => server.close(done));
  assert.ok(resolve(directory).startsWith(resolve(tmpdir()) + '\\'));
  await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
