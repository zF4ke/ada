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
const directory = await mkdtemp(join(tmpdir(), 'Ada settings recovery ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const embedding = { model: 'openai/text-embedding-3-small', providers: ['openai'], dimensions: 1536, generation: 'fixture-embedding' };
const metadata = { id: embedding.model, name: 'Text embedding 3 small', observedAt: new Date().toISOString(), modalities: ['text'], intelligence: null, endpoints: [{ provider: 'openai', price: { input: 0.00000002, output: 0, perRequest: 0, image: 0, audio: 0 }, contextLength: 8192, supportedParameters: [] }] };
fixture.models.connections.openrouter = true;
let metadataReads = 0, configurationWrites = 0, failMetadata = false;
const server = createServer((req, res) => { void (async () => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const answer = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') answer({ version: 1, instanceId });
  else if (url.pathname === '/v1/models/embedding/refresh') { metadataReads++; fixture.models.embeddingMetadata = failMetadata ? { ...metadata, error: 'Fixture metadata unavailable' } : metadata; answer(fixture.models.embeddingMetadata); }
  else if (url.pathname === '/v1/models/configuration') { let body = ''; for await (const chunk of req) body += chunk; fixture.models.configuration = JSON.parse(body); configurationWrites++; answer(fixture.models); }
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
  const mode = process.argv[2] ?? 'memory';
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  if (mode === 'memory') {
    await page.getByRole('tab', { name: 'Memory', exact: true }).click();
    const toggle = page.getByRole('switch', { name: 'Find memories by meaning', exact: true });
    await page.waitForFunction(() => ![...document.querySelectorAll('input[role=switch]')].find(input => input.closest('label')?.textContent.includes('Find memories by meaning'))?.disabled, undefined, { timeout: 3000 });
    assert.ok(metadataReads > 0, 'Opening Memory loads the missing search metadata');
    await toggle.check(); await page.waitForFunction(async () => Boolean((await window.ada.models()).configuration.embedding));
    const generation = fixture.models.configuration.embedding.generation;
    await toggle.uncheck(); await page.waitForFunction(async () => !(await window.ada.models()).configuration.embedding);
    await toggle.check(); await page.waitForFunction(async () => Boolean((await window.ada.models()).configuration.embedding));
    assert.equal(configurationWrites, 3);
    assert.equal(fixture.models.configuration.embedding.generation, generation, 'Toggling search resumes the existing index generation.');
    await page.getByText(/^\$0[.,]02 \/ 1M input tokens$/).waitFor();
    failMetadata = true; await page.getByRole('button', { name: 'Refresh memory search information', exact: true }).click();
    await page.getByText('Could not refresh memory search information. Use Refresh to try again.', { exact: true }).waitFor();
    await toggle.uncheck(); assert.equal(await toggle.isDisabled(), true);
    failMetadata = false; await page.getByRole('button', { name: 'Refresh memory search information', exact: true }).click();
    await page.waitForFunction(() => ![...document.querySelectorAll('input[role=switch]')].find(input => input.closest('label')?.textContent.includes('Find memories by meaning'))?.disabled);
    await toggle.check(); assert.equal(fixture.models.configuration.embedding.generation, generation);
    const reads = metadataReads;
    await page.getByRole('tab', { name: 'General', exact: true }).click();
    await page.getByRole('tab', { name: 'Memory', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Refresh memory search information', exact: true }).isDisabled(), false);
    assert.equal(metadataReads, reads, 'Fresh pricing is reused when returning to Memory.');
  } else if (mode === 'windows') {
    const initial = await page.evaluate(() => window.ada.state());
    await desktop.evaluate(({ ipcMain, BrowserWindow }, initial) => {
      for (const [channel, key] of [['ada:auto-hide', 'autoHide'], ['ada:open-expanded', 'openExpanded']]) {
        ipcMain.removeHandler(channel); ipcMain.handle(channel, async (_event, value) => { await new Promise(resolve => setTimeout(resolve, 600)); initial.local[key] = value; BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').webContents.send('ada:state-change', initial); });
      }
    }, initial);
    const hide = page.getByRole('switch', { name: 'Hide Ada when it loses focus', exact: true }), expanded = page.getByRole('switch', { name: 'Open expanded', exact: true });
    await hide.check(); assert.equal(await expanded.isDisabled(), false, 'Saving auto-hide must not dim the Open expanded switch');
    assert.equal(await hide.evaluate(input => getComputedStyle(input).opacity), '1', 'Saving must not flash a dimmed switch.');
    await expanded.check(); await page.waitForTimeout(800);
    assert.equal(await hide.isChecked(), true); assert.equal(await expanded.isChecked(), true);
    await hide.uncheck(); assert.equal(await expanded.isDisabled(), false); await page.waitForTimeout(700);
    assert.equal(await expanded.isChecked(), true);
  } else if (mode === 'shortcuts') {
    await desktop.evaluate(({ ipcMain }) => { ipcMain.removeHandler('ada:navigation-shortcuts'); ipcMain.handle('ada:navigation-shortcuts', async (_event, value) => { await new Promise(resolve => setTimeout(resolve, 600)); globalThis.savedShortcuts = value; }); });
    await page.getByRole('button', { name: 'Clear Conversation shortcut', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Record Tasks shortcut', exact: true }).isDisabled(), false, 'Saving one shortcut must not dim every shortcut row');
    assert.equal(await page.getByRole('button', { name: 'Reset view shortcuts', exact: true }).isDisabled(), false);
    await page.getByRole('button', { name: 'Clear Tasks shortcut', exact: true }).click(); await page.waitForTimeout(1400);
    const saved = await desktop.evaluate(() => globalThis.savedShortcuts); assert.equal(saved.conversation, null); assert.equal(saved.tasks, null);
  } else if (mode === 'source') {
    await desktop.evaluate(({ ipcMain }) => { ipcMain.removeHandler('ada:personal-source'); ipcMain.handle('ada:personal-source', () => ({ configuration: { version: 1, mode: 'local', repository: null }, upstream: 'https://github.com/example/ada', runningCommit: 'fixture', sourcePath: 'C:/Fixture/Ada', githubCli: false })); });
    await page.getByRole('button', { name: 'Manage source and updates', exact: true }).click();
    const field = page.getByLabel('Existing local Ada checkout, optional', { exact: true }); await field.scrollIntoViewIfNeeded();
    const style = await field.evaluate(input => { const style = getComputedStyle(input); return { height: input.getBoundingClientRect().height, radius: style.borderRadius, background: style.backgroundColor, font: style.fontFamily, size: style.fontSize }; });
    assert.ok(style.height >= 36, JSON.stringify(style)); assert.equal(style.radius, '8px'); assert.equal(style.background, 'rgb(17, 17, 17)'); assert.equal(style.size, '14px');
    await mkdir('artifacts/settings-recovery', { recursive: true });
    for (const width of [460, 760]) {
      await desktop.evaluate(({ BrowserWindow }, width) => { const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html'); view.emit('will-resize'); view.setSize(width, 740); view.emit('resized'); }, width);
      await field.scrollIntoViewIfNeeded();
      await page.getByRole('dialog', { name: 'Your Ada source', exact: true }).screenshot({ path: `artifacts/settings-recovery/source-input-${width}.png` });
      assert.equal(await page.getByRole('dialog', { name: 'Your Ada source', exact: true }).evaluate(element => element.scrollWidth > element.clientWidth), false);
    }
    await page.getByRole('radio', { name: /Fork URL/ }).check();
    assert.equal(await page.getByLabel('Repository URL', { exact: true }).evaluate(input => getComputedStyle(input).borderRadius), '8px');
    await page.getByRole('radio', { name: /GitHub CLI/ }).check();
    assert.equal(await page.getByLabel('New fork name', { exact: true }).evaluate(input => getComputedStyle(input).backgroundColor), 'rgb(17, 17, 17)');
  }
  console.log(JSON.stringify({ mode, passed: true, metadataReads, configurationWrites }));
} finally {
  await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
