import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { pluginPreviewFixture } from './plugin-preview-fixture.mjs';
import { mainDesktopPage, requireDesktopEntry } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';
import { experimentalUiFixture } from './experimental-ui-fixture.mjs';

await requireDesktopEntry();
const baseline = process.argv.includes('--baseline');
const foundation = process.argv.includes('--foundation');
const output = resolve('artifacts/experimental-ui', baseline ? 'before' : foundation ? 'foundation' : 'after');
await mkdir(output, { recursive: true });
const directory = await mkdtemp(join(tmpdir(), 'Ada design inspection '));
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const fixture = productPreviewFixture(), plugins = await pluginPreviewFixture({ instanceId });
const states = experimentalUiFixture();
let failSource = false;
const server = createServer(async (request, response) => {
  try {
    if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
    const url = new URL(request.url, 'http://localhost');
    if (url.pathname === '/v1/knowledge/input' && failSource) { response.writeHead(503).end('{}'); return; }
    if (url.pathname === '/v1/health') { response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ version: 1, instanceId })); }
    else if (!await plugins.handle(request, response, url) && !states.handle(request, response, url)) fixture.handle(request, response, url);
  } catch { response.writeHead(500).end(JSON.stringify({ message: 'The disposable fixture could not answer this request.' })); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: 'Keep this experimental design draft', outbox: [], shortcut: 'Control+Alt+Shift+F9', autoHide: false, alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  app = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  const page = await mainDesktopPage(app); await backgroundDesktop(app);
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await page.evaluate(() => window.ada.setKeepOpen(true));
  const rail = app.windows().find(page => page.url().endsWith('?navigation')); assert.ok(rail);
  const resize = width => app.evaluate(({ BrowserWindow }, width) => {
    const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html');
    window.emit('will-resize'); window.setSize(width, 680); window.emit('resized');
  }, width);
  for (const name of ['Conversation', 'Tasks', 'Memory', 'Apps', 'Devices', 'Costs', 'Recovery', 'Settings']) {
    await rail.getByRole('button', { name, exact: true }).click();
    await page.waitForTimeout(400);
    if (name === 'Settings') await page.getByRole('tab', { name: 'General', exact: true }).click();
    for (const width of [460, 760]) { await resize(width); await page.waitForTimeout(300); await page.screenshot({ path: join(output, `${name.toLowerCase()}-${width}.png`) }); }
  }
  if (!baseline && !foundation) {
    await rail.getByRole('button', { name: 'Conversation', exact: true }).click();
    for (const failed of [false, true]) {
      failSource = failed;
      await page.locator('.message').first().hover();
      await page.getByRole('button', { name: 'Inspect saved source', exact: true }).first().click();
      await page.getByRole('region', { name: 'Source details', exact: true }).waitFor();
      await page.waitForTimeout(600);
      const sourceGeometry = await page.locator('.knowledge-panel').evaluate(element => ({ available: element.clientHeight, content: element.querySelector('.knowledge-panel-content').scrollHeight, height: innerHeight }));
      console.log(JSON.stringify({ sourceFailed: failed, sourceGeometry }));
      assert.ok(sourceGeometry.available >= Math.min(440, sourceGeometry.content) - 2, 'The source reader grows to fit the source or error without a clipped footer.');
      await page.screenshot({ path: join(output, failed ? 'source-error.png' : 'source-reader.png') });
      await page.getByRole('button', { name: 'Close source details', exact: true }).click();
      await page.getByRole('region', { name: 'Source details', exact: true }).waitFor({ state: 'detached' });
    }
    failSource = false;
    await rail.getByRole('button', { name: 'Memory', exact: true }).click(); await resize(760);
    const record = page.locator('.memory-result').nth(9); await record.scrollIntoViewIfNeeded();
    const position = (await record.boundingBox()).y;
    await record.click(); await page.getByRole('tab', { name: 'Content', exact: true }).waitFor();
    await page.getByRole('button', { name: 'Back to memory', exact: true }).click();
    assert.ok(Math.abs((await record.boundingBox()).y - position) < 1, 'Returning from a memory record restores the reading position.');
    assert.equal(await record.evaluate(element => element === document.activeElement), true, 'Returning restores keyboard focus to the record.');
    await page.getByRole('tab', { name: 'Review', exact: true }).click(); await page.getByRole('tab', { name: 'Findings', exact: true }).waitFor();
    await page.waitForTimeout(400);
    await page.screenshot({ path: join(output, 'memory-review.png') });
    await page.getByRole('button', { name: 'Review cadence and limits', exact: true }).click();
    await page.getByRole('dialog', { name: 'Review cadence and limits', exact: true }).waitFor();
    await page.screenshot({ path: join(output, 'review-settings.png') });
    await page.keyboard.press('Escape'); await page.getByRole('dialog', { name: 'Review cadence and limits', exact: true }).waitFor({ state: 'detached' });
    await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  }
  await page.getByRole('tab', { name: 'Plugins', exact: true }).click();
  const library = page.getByRole('region', { name: 'Plugin library', exact: true });
  await library.getByRole('button', { name: 'Google Calendar and Tasks', exact: true }).waitFor();
  await resize(760); await page.waitForTimeout(500);
  const first = library.locator('.plugin-row').first();
  const before = await first.boundingBox();
  const now = new Date().toISOString();
  plugins.library.jobs = [{ id: randomUUID(), kind: 'select', status: 'running', acceptedAt: now, updatedAt: now, progress: { id: randomUUID(), phase: 'resolving', detail: 'Checking dependencies', at: now } }];
  await library.getByRole('button', { name: 'Stop operation', exact: true }).waitFor();
  await page.waitForTimeout(350);
  const after = await first.boundingBox();
  await page.screenshot({ path: join(output, 'plugins-operation.png') });
  const pin = page.locator('.pin-toggle');
  const position = () => pin.locator('svg').evaluate(element => { const box = element.getBoundingClientRect(); return { x: box.x, y: box.y, width: box.width, height: box.height }; });
  const resting = await position(); await pin.hover(); await page.mouse.down(); await page.waitForTimeout(110); const pressed = await position(); await page.mouse.up(); await page.waitForTimeout(400);
  const frames = await page.evaluate(() => new Promise(done => { const intervals = []; let previous; const frame = at => { if (previous !== undefined) intervals.push(at - previous); previous = at; if (intervals.length < 90) requestAnimationFrame(frame); else done(intervals); }; requestAnimationFrame(frame); }));
  const sorted = [...frames].sort((a, b) => a - b);
  const result = { baseline, pluginRowDisplacement: Math.abs(after.y - before.y), pinPressDisplacement: Math.max(...Object.keys(resting).map(key => Math.abs(pressed[key] - resting[key]))), rendererFrameMedianMs: sorted[Math.floor(sorted.length / 2)], rendererFrameP95Ms: sorted[Math.ceil(sorted.length * .95) - 1], framesOver32Ms: frames.filter(value => value > 32).length,
    limits: 'Disposable offscreen native fixture with background throttling disabled. Renderer intervals do not establish physical monitor smoothness.' };
  await writeFile(join(output, 'motion.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result));
  if (!baseline && !foundation) { assert.ok(result.pluginRowDisplacement < 1, 'Operation feedback does not push the collection'); }
} finally {
  await app?.close(); for (const client of fixture.clients) client.end(); await new Promise(done => server.close(done));
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
