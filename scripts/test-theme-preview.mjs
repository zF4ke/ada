import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { pluginPreviewFixture } from './plugin-preview-fixture.mjs';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada palette preview ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const plugins = await pluginPreviewFixture({ instanceId });
const server = createServer(async (req, res) => {
  try {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/v1/health') res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ version: 1, instanceId }));
    else if (!await plugins.handle(req, res, url)) fixture.handle(req, res, url);
  } catch (error) { res.writeHead(500).end(JSON.stringify({ message: error.message })); }
});
let desktop;
const evidence = resolve('artifacts/theme-preview');
try {
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  await mkdir(join(directory, 'desktop'), { recursive: true }); await mkdir(evidence, { recursive: true });
  await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
  await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: 'Keep my palette preview draft', outbox: [], shortcut: 'Control+Alt+Shift+F9', autoHide: false, alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
  const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion'], env });
  const page = await mainDesktopPage(desktop); await backgroundDesktop(desktop);
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await page.evaluate(() => window.ada.setKeepOpen(true));
  const rail = desktop.windows().find(page => page.url().endsWith('?navigation')); assert.ok(rail);
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Plugins', exact: true }).click();
  const library = page.getByRole('region', { name: 'Plugin library', exact: true });
  await library.getByRole('combobox', { name: 'Runs in', exact: true }).click();
  await page.getByRole('option', { name: 'Desktop app', exact: true }).click();
  await library.getByRole('button', { name: 'Themes', exact: true }).click();
  const github = library.locator('.plugin-row').filter({ has: page.getByRole('button', { name: 'GitHub Dark', exact: true }) });
  await github.waitFor();
  const preview = async () => github.locator('.plugin-palette-preview > i').evaluateAll(elements => elements.map(element => getComputedStyle(element).backgroundColor));
  const rows = [];
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); window.setSize(width, 680); }, width);
    const colors = await preview();
    await github.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(evidence, `github-${width}.png`), animations: 'disabled' });
    assert.ok(colors.includes('rgb(88, 166, 255)'), `GitHub Dark's blue interaction accent is missing from its preview: ${colors.join(', ')}`);
    assert.equal(await library.evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
    const typography = await github.locator('.plugin-name').evaluate(element => { const s=getComputedStyle(element); return { family:s.fontFamily,size:s.fontSize,weight:s.fontWeight,lineHeight:s.lineHeight }; });
    assert.equal(typography.size, '14px'); assert.equal(typography.weight, '600');
    rows.push({ width, colors, typography });
  }
  const selections = await page.evaluate(async () => (await window.ada.plugins('desktop')).state);
  await github.getByRole('button', { name: 'Use theme', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.pluginTheme?.includes('github-dark'));
  const accent = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--text-accent').trim());
  assert.equal(accent, '#58a6ff');
  assert.deepEqual(await page.evaluate(async () => (await window.ada.plugins('desktop')).state), selections);
  await library.locator('.plugin-row').filter({ has: page.getByRole('button', { name: 'Paper', exact: true }) }).getByRole('button', { name: 'Use theme', exact: true }).click();
  await page.waitForFunction(() => document.documentElement.dataset.themeAppearance === 'light');
  assert.deepEqual(await preview(), rows[0].colors, 'Another selected theme cannot recolor GitHub Dark’s preview.');
  assert.equal(await page.locator('textarea').first().inputValue(), 'Keep my palette preview draft');
  await writeFile(join(evidence, 'results.json'), JSON.stringify({ passed: true, rows, appliedAccent: accent, themeSelectionPreserved: true }, null, 2));
  console.log(JSON.stringify({ passed: true, rows, appliedAccent: accent }));
} finally {
  await desktop?.close(); for (const client of fixture.clients) client.end();
  await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir()));
  await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
