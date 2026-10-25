import { _electron as electron } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { pluginPreviewFixture } from './plugin-preview-fixture.mjs';
import { mainDesktopPage, requireDesktopEntry } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';
import { encodeArchive } from '../packages/plugins/src/archive.ts';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada optional updates ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex'), plugins = await pluginPreviewFixture({ instanceId });
const root = resolve('dist/server/plugins/ada.theme-orchid'), manifest = JSON.parse(await readFile(join(root, 'ada-plugin.json'), 'utf8'));
manifest.version = '1.2.0';
const files = new Map(await Promise.all(manifest.files.map(async file => [file.path, await readFile(join(root, file.path))])));
const archive = encodeArchive(manifest, files), archiveHash = createHash('sha256').update(archive).digest('hex');
const installer = Buffer.from('This is a test fixture. Never execute it.'), installerHash = createHash('sha256').update(installer).digest('hex');
const catalog = { format: 1, id: 'test.updates', packages: [{ id: manifest.id, version: manifest.version, name: manifest.name, description: manifest.description, url: 'https://example.test/orchid.ada-plugin', bytes: archive.length, sha256: archiveHash }] };
const release = { draft: false, prerelease: false, tag_name: 'v0.16.4', html_url: 'https://github.com/zF4ke/ada/releases/tag/v0.16.4', body: '## Update fixture\n\nReadable release notes.', assets: [{ name: 'Ada-Setup-0.16.4.exe', browser_download_url: 'https://github.com/zF4ke/ada/releases/download/v0.16.4/Ada-Setup-0.16.4.exe', size: installer.length, digest: 'sha256:' + installerHash }] };
const server = createServer((req, res) => { void (async () => {
  if (req.headers.authorization !== 'Bearer ' + token) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const answer = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') answer({ version: 1, instanceId });
  else if (url.pathname === '/v1/runtime') answer({ selection: null, build: { version: '0.16.3', commit: null }, changes: [], engines: { selection: null, changes: [] } });
  else if (url.pathname === '/v1/plugins/catalog') answer({ format: 1, id: 'empty.server', packages: [] });
  else if (await plugins.handle(req, res, url)) return;
  else fixture.handle(req, res, url);
})().catch(error => { if (!res.headersSent) res.writeHead(500); res.end(JSON.stringify({ message: error.message })); }); });
await new Promise(done => server.listen(0, '127.0.0.1', done));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: 'Keep this draft during updates.', outbox: [], autoHide: false, alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop;
try {
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  const page = await mainDesktopPage(desktop); await backgroundDesktop(desktop);
  await page.waitForFunction(async () => (await window.ada.state()).connection === 'connected');
  await desktop.evaluate((_electron, data) => {
    const original = globalThis.fetch; globalThis.updateFixtureRequests = []; globalThis.holdUpdateInstaller = true;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith('https://api.github.com/repos/zF4ke/ada/releases')) { globalThis.updateFixtureRequests.push('release'); return Response.json([data.release]); }
      if (url === 'https://raw.githubusercontent.com/zF4ke/ada-plugins/main/catalog.json') { globalThis.updateFixtureRequests.push('catalog'); return Response.json(data.catalog); }
      if (url === data.catalog.packages[0].url) { globalThis.updateFixtureRequests.push('plugin'); return new Response(Buffer.from(data.archive, 'base64')); }
      if (url === data.release.assets[0].browser_download_url) {
        globalThis.updateFixtureRequests.push('installer'); const bytes = Buffer.from(data.installer, 'base64');
        if (!globalThis.holdUpdateInstaller) return new Response(bytes);
        return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes.subarray(0, 4)); init.signal.addEventListener('abort', () => controller.error(new DOMException('Cancelled', 'AbortError')), { once: true }); } }));
      }
      return original(input, init);
    };
  }, { release, catalog, archive: archive.toString('base64'), installer: installer.toString('base64') });
  const rail = desktop.windows().find(view => view.url().endsWith('?navigation'));
  await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
  const updates = page.getByRole('region', { name: 'Updates', exact: true }); await updates.waitFor();
  await updates.getByRole('button', { name: 'Check now', exact: true }).click();
  await updates.getByText('0.16.3 → 0.16.4', { exact: true }).waitFor();
  await updates.getByRole('button', { name: 'Download and review', exact: true }).waitFor();
  assert.deepEqual(await desktop.evaluate(() => globalThis.updateFixtureRequests.filter(value => ['installer', 'plugin'].includes(value))), []);
  assert.equal(await rail.getByRole('button', { name: 'Recovery', exact: true }).getAttribute('aria-description'), '2 updates available');
  await updates.getByRole('button', { name: 'Download update', exact: true }).click();
  await updates.getByRole('button', { name: 'Cancel download', exact: true }).waitFor();
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
  await updates.getByRole('button', { name: 'Cancel download', exact: true }).click();
  await updates.getByText('Download cancelled.', { exact: true }).waitFor();
  await desktop.evaluate(() => { globalThis.holdUpdateInstaller = false; });
  await updates.getByRole('button', { name: 'Download update', exact: true }).click();
  await updates.getByRole('button', { name: 'Review in Setup', exact: true }).waitFor();
  assert.equal(await page.evaluate(async () => (await window.ada.updates()).download.ready), true);
  await updates.getByRole('button', { name: 'Release notes', exact: true }).click();
  await page.getByRole('dialog', { name: 'Ada 0.16.4', exact: true }).getByRole('heading', { name: 'Update fixture', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await updates.getByRole('button', { name: 'Download and review', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Update Orchid', exact: true }); await review.waitFor();
  await review.getByText('No managed permissions requested.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(async () => (await window.ada.plugins('desktop')).state.active.packages.some(item => item.enabled && item.package.id === 'ada.theme-orchid')), false);
  await page.keyboard.press('Escape');
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
  await updates.getByRole('button', { name: 'Review downloaded update', exact: true }).click();
  await review.getByRole('button', { name: 'Keep downloaded version', exact: true }).click();
  await review.waitFor({ state: 'hidden' });
  await updates.getByRole('button', { name: 'Check now', exact: true }).click();
  await page.waitForFunction(async () => !(await window.ada.updates()).checking);
  assert.equal(await updates.getByRole('button', { name: 'Download and review', exact: true }).count(), 0);
  assert.equal(await page.evaluate(async () => (await window.ada.state()).local.draft), 'Keep this draft during updates.');
  await mkdir('tmp/desktop', { recursive: true });
  const geometry = [];
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html'); view.setBounds({ x: -30000, y: 0, width, height: 620 }); }, width);
    await page.waitForTimeout(400);
    const measured = await updates.evaluate(element => { const heading = element.querySelector('h2'), style = getComputedStyle(heading); return { width: innerWidth, contentWidth: document.documentElement.scrollWidth, family: style.fontFamily, size: style.fontSize, weight: style.fontWeight }; });
    assert.equal(measured.contentWidth, measured.width); assert.equal(measured.size, '16px'); assert.equal(measured.weight, '600'); geometry.push(measured);
    await page.screenshot({ path: `tmp/desktop/optional-updates-${width}.png` });
  }
  const axe = await new AxeBuilder({ page }).setLegacyMode().include('.recovery-updates').withTags(['wcag2a', 'wcag2aa']).analyze(); assert.deepEqual(axe.violations.map(item => ({ id: item.id, impact: item.impact })), []);
  console.log(JSON.stringify({ metadataOnlyChecks: true, quietRecoveryBadge: true, explicitInstallerDownload: true, cancellationAndRetry: true, verifiedInstaller: true, pluginReview: true, disabledPreserved: true, draftPreserved: true, geometry, axe: true }));
  await desktop.close(); desktop = undefined;
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--ada-server-manager', '--mute-audio'], env });
  const manager = await mainDesktopPage(desktop, 'ada://app/index.html?server-manager');
  manager.on('pageerror', error => console.log('Manager renderer error: ' + error.message));
  await desktop.evaluate(({ BrowserWindow }) => { for (const view of BrowserWindow.getAllWindows()) view.webContents.setBackgroundThrottling(false); });
  await manager.getByRole('button', { name: 'Recovery', exact: true }).click();
  await manager.getByRole('region', { name: 'Updates', exact: true }).waitFor();
  assert.equal(await manager.evaluate(async () => (await window.ada.updates()).checkedAt), undefined);
  const managerAxe = await new AxeBuilder({ page: manager }).setLegacyMode().include('.recovery-updates').withTags(['wcag2a', 'wcag2aa']).analyze(); assert.deepEqual(managerAxe.violations.map(item => item.id), []);
  console.log(JSON.stringify({ serverManagerRecovery: true, serverManagerUpdateBridge: true, serverManagerAxe: true }));
} catch (error) {
  const page = desktop?.windows().find(view => view.url().startsWith('ada://app/index.html'));
  if (page) console.log(JSON.stringify(await page.evaluate(async () => ({ text: document.body.innerText, updates: await window.ada.updates(), desktop: await window.ada.plugins('desktop').then(value => ({ active: value.state.active, jobs: value.jobs, items: value.installed.map(item => ({ reference: item.reference, origin: item.receipt.origin, integrity: item.integrity })) })) }))));
  throw error;
} finally {
  await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
