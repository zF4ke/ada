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
import { canonical } from '../packages/plugins/src/identity.ts';
import { encodeArchive } from '../packages/plugins/src/archive.ts';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada optional updates ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex'), plugins = await pluginPreviewFixture({ instanceId });
const assets = [];
for (const id of ['ada.discord', 'ada.theme-paper', 'ada.google-calendar', 'ada.theme-orchid']) {
  const root = resolve('dist/server/plugins/' + id), manifest = JSON.parse(await readFile(join(root, 'ada-plugin.json'), 'utf8'));
  manifest.version = manifest.version.split('.').map((part, index) => index === 1 ? String(Number(part) + 1) : part).join('.');
  const files = new Map(await Promise.all(manifest.files.map(async file => [file.path, await readFile(join(root, file.path))])));
  const archive = encodeArchive(manifest, files), sha256 = createHash('sha256').update(archive).digest('hex');
  const reference = { id, version: manifest.version, digest: createHash('sha256').update(canonical(manifest)).digest('hex') };
  assets.push({ manifest, reference, archive: archive.toString('base64'), catalog: { id, version: manifest.version, name: manifest.name, description: manifest.description, url: 'https://example.test/' + id + '.ada-plugin', bytes: archive.length, sha256 } });
}
const installer = Buffer.from('This is a test fixture. Never execute it.'), installerHash = createHash('sha256').update(installer).digest('hex');
const catalog = { format: 1, id: 'test.updates', packages: assets.map(item => item.catalog) };
const currentVersion = JSON.parse(await readFile('package.json', 'utf8')).version;
const nextVersion = currentVersion.split('.').map((part, index) => index === 2 ? String(Number(part) + 1) : part).join('.');
async function until(check) {
  const deadline = Date.now() + 15_000;
  while (!await check()) {
    if (Date.now() >= deadline) throw new Error('Update fixture did not reach its expected state.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}
const release = { draft: false, prerelease: false, tag_name: 'v' + nextVersion, html_url: 'https://github.com/zF4ke/ada/releases/tag/v' + nextVersion, body: '## Update fixture\n\nReadable release notes.', assets: [{ name: 'Ada-Setup-' + nextVersion + '.exe', browser_download_url: 'https://github.com/zF4ke/ada/releases/download/v' + nextVersion + '/Ada-Setup-' + nextVersion + '.exe', size: installer.length, digest: 'sha256:' + installerHash }] };
let catalogEmpty = false, heldBuildId;
const unrelatedBuildId = randomUUID();
plugins.library.jobs.push({ id: unrelatedBuildId, status: 'running', progress: { phase: 'building' } });
const server = createServer((req, res) => { void (async () => {
  if (req.headers.authorization !== 'Bearer ' + token) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const answer = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') answer({ version: 1, instanceId });
  else if (url.pathname === '/v1/runtime') answer({ selection: null, build: { version: '0.16.3', commit: null }, changes: [], engines: { selection: null, changes: [] } });
  else if (url.pathname === '/v1/plugins/catalog') answer(catalogEmpty ? { ...catalog, packages: [] } : catalog);
  else if (url.pathname === '/v1/plugins/command' && req.method === 'POST') {
    assert.equal(req.headers['x-ada-plugin-host'], instanceId);
    let raw = ''; for await (const chunk of req) raw += chunk; const command = JSON.parse(raw);
    plugins.requests.push(structuredClone(command));
    if (command.kind === 'install') {
      const asset = assets.find(item => item.catalog.id === command.source.id); assert.ok(asset); assert.equal(command.source.sha256, asset.catalog.sha256);
      const operationId = randomUUID();
      plugins.library.installed.push({ reference: asset.reference, manifest: asset.manifest, receipt: { format: 1, package: asset.reference, manifestDigest: asset.reference.digest, origin: { kind: 'catalog', catalog: 'https://raw.githubusercontent.com/zF4ke/ada-plugins/main/catalog.json', artifact: asset.catalog.url, digest: asset.catalog.sha256 }, acquiredAt: new Date().toISOString() }, path: 'fixture', integrity: 'verified' });
      plugins.library.jobs.push({ id: operationId, status: 'completed' }); answer({ operationId });
    } else if (command.kind === 'select') {
      assert.equal(command.expectedGeneration, plugins.library.state.active.generation);
      heldBuildId = randomUUID(); plugins.library.jobs.push({ id: heldBuildId, status: 'running', progress: { phase: 'checking' } }); answer({ operationId: heldBuildId });
    } else if (command.kind === 'cancel-job') {
      assert.equal(command.jobId, heldBuildId); const job = plugins.library.jobs.find(job => job.id === heldBuildId); job.status = 'interrupted'; answer({ cancelled: true });
    } else throw new Error('Unexpected update fixture command.');
  }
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
  await page.evaluate(async () => {
    const item = (await window.ada.plugins('desktop')).installed.find(item => item.reference.id === 'ada.theme-orchid');
    await window.ada.setTheme({ package: item.reference, themeId: 'orchid' });
  });
  await desktop.evaluate((_electron, data) => {
    const original = globalThis.fetch; globalThis.updateFixtureRequests = []; globalThis.holdUpdateInstaller = true;
    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url.startsWith('https://api.github.com/repos/zF4ke/ada/releases')) { globalThis.updateFixtureRequests.push('release'); return Response.json(globalThis.updateFixtureNoAda ? [] : [data.release]); }
      if (url === 'https://raw.githubusercontent.com/zF4ke/ada-plugins/main/catalog.json') { globalThis.updateFixtureRequests.push('catalog'); return Response.json(globalThis.updateFixtureEmptyCatalog ? { ...data.catalog, packages: [] } : data.catalog); }
      const asset = data.assets.find(item => item.catalog.url === url);
      if (asset) { globalThis.updateFixtureRequests.push('plugin'); const bytes = Buffer.from(asset.archive, 'base64'); if (!globalThis.holdPluginTransfers) return new Response(bytes); return new Response(new ReadableStream({ start(controller) { init.signal.addEventListener('abort', () => controller.error(new DOMException('Cancelled', 'AbortError')), { once: true }); const half = Math.max(1, Math.floor(bytes.length / 2)); controller.enqueue(bytes.subarray(0, half)); globalThis.releasePluginTransfer = () => { controller.enqueue(bytes.subarray(half)); controller.close(); }; } }), { headers: { 'Content-Length': String(bytes.length) } }); }
      if (url === data.release.assets[0].browser_download_url) {
        globalThis.updateFixtureRequests.push('installer'); const bytes = Buffer.from(data.installer, 'base64');
        if (!globalThis.holdUpdateInstaller) return new Response(bytes);
        return new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes.subarray(0, 4)); init.signal.addEventListener('abort', () => controller.error(new DOMException('Cancelled', 'AbortError')), { once: true }); } }));
      }
      return original(input, init);
    };
  }, { release, catalog, assets, installer: installer.toString('base64') });
  const rail = desktop.windows().find(view => view.url().endsWith('?navigation'));
  await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
  const updates = page.getByRole('region', { name: 'Updates', exact: true }); await updates.waitFor();
  const check = async () => {
    await updates.getByRole('button', { name: 'Check now', exact: true }).click();
    await page.evaluate(() => window.ada.checkUpdates());
  };
  await check();
  await updates.getByText(currentVersion + ' → ' + nextVersion, { exact: true }).waitFor();
  await updates.getByRole('button', { name: 'Download and review', exact: true }).first().waitFor();
  assert.equal(await updates.getByRole('button', { name: 'Download and review', exact: true }).count(), 4);
  assert.deepEqual(await desktop.evaluate(() => globalThis.updateFixtureRequests.filter(value => ['installer', 'plugin'].includes(value))), []);
  assert.equal(await rail.getByRole('button', { name: 'Recovery', exact: true }).getAttribute('aria-description'), '5 updates available');
  await mkdir('artifacts/update-groups', { recursive: true });
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(width, 740), width);
    await page.waitForTimeout(250); await updates.scrollIntoViewIfNeeded();
    await page.screenshot({ path: 'artifacts/update-groups/available-' + width + '.png' });
  }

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
  await page.getByRole('dialog', { name: 'Ada ' + nextVersion, exact: true }).getByRole('heading', { name: 'Update fixture', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await desktop.evaluate(() => { globalThis.holdPluginTransfers = true; });
  await updates.getByRole('button', { name: 'Update all', exact: true }).click();
  await updates.locator('.update-status').getByText(/Downloading/).waitFor();
  await until(async () => await updates.locator('.update-plugin-progress').count() === 4);
  const alignment = await updates.locator('.update-status').evaluate(element => { const icon = element.querySelector('.ui-spinner').getBoundingClientRect(), text = element.querySelector('span:not(.ui-spinner)').getBoundingClientRect(); return { centers: Math.abs(icon.y + icon.height / 2 - text.y - text.height / 2), gap: text.x - icon.right }; });
  assert.ok(alignment.centers <= 1 && alignment.gap >= 8);
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(width, 740), width);
    await page.waitForTimeout(250);
    const widths = await updates.locator('.update-plugin-progress progress').evaluateAll(bars => bars.map(bar => bar.getBoundingClientRect().width));
    assert.ok(Math.max(...widths) - Math.min(...widths) <= 1, 'Every plugin progress bar has the same width.');
    await page.screenshot({ path: 'artifacts/update-groups/progress-' + width + '.png' });
  }
  await until(() => desktop.evaluate(() => typeof globalThis.releasePluginTransfer === 'function'));
  await updates.getByRole('button', { name: 'Cancel update', exact: true }).click();
  await updates.getByText('Update cancelled.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(async () => (await window.ada.updates()).pluginBatchReview), undefined);
  assert.ok((await page.evaluate(async () => (await window.ada.plugins('desktop')).state.active.packages)).every(item => item.package.version !== '1.2.0'));
  await desktop.evaluate(() => { globalThis.holdPluginTransfers = false; });
  await updates.getByRole('button', { name: 'Update all', exact: true }).click();

  const review = page.getByRole('dialog', { name: 'Review plugin updates', exact: true }); await review.waitFor();
  await review.getByText('No managed permissions requested.', { exact: true }).first().waitFor();
  assert.equal(await review.locator('.update-review-package').count(), 4);
  assert.equal(await page.evaluate(async () => (await window.ada.updates()).pluginBatchReview.items.length), 4);
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(width, 740), width);
    await page.waitForTimeout(250);
    await review.locator('.update-review-package').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `artifacts/update-groups/review-top-${width}.png` });
    await review.getByRole('button', { name: 'Apply updates', exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `artifacts/update-groups/review-actions-${width}.png` });
  }
  assert.equal(await page.evaluate(async () => (await window.ada.plugins('desktop')).state.active.packages.some(item => item.enabled && item.package.id === 'ada.theme-orchid')), false);
  await page.keyboard.press('Escape');
  catalogEmpty = true;
  await desktop.evaluate(() => { globalThis.updateFixtureEmptyCatalog = true; globalThis.updateFixtureNoAda = true; });
  await check();
  await page.waitForFunction(async () => !(await window.ada.updates()).checking);
  assert.equal(await page.evaluate(async () => (await window.ada.updates()).plugins.length), 0);
  await updates.getByRole('button', { name: 'Review downloaded updates', exact: true }).waitFor();
  assert.equal(await updates.getByText('No newer versions found.', { exact: true }).count(), 0);
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
  await updates.getByRole('button', { name: 'Review downloaded updates', exact: true }).click();
  await review.getByRole('button', { name: 'Apply updates', exact: true }).click();
  await review.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(async () => (await window.ada.theme()).selection.package.version), '1.2.0');
  assert.equal(plugins.requests.filter(item => item.kind === 'select').length, 1);
  const runningUpdate = updates.getByRole('group', { name: 'Plugin updates update', exact: true });
  await runningUpdate.getByText('Running checks / Ada server', { exact: true }).waitFor();
  await rail.getByRole('button', { name: 'Tasks', exact: true }).click();
  await rail.getByRole('button', { name: 'Recovery', exact: true }).click();
  await runningUpdate.getByRole('button', { name: 'Cancel update', exact: true }).click();
  await updates.getByText('Update operation stopped.', { exact: true }).waitFor();
  assert.equal(plugins.library.jobs.find(job => job.id === heldBuildId).status, 'interrupted');
  assert.equal(plugins.library.jobs.find(job => job.id === unrelatedBuildId).status, 'running');

  await check();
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
  console.log(JSON.stringify({ metadataOnlyChecks: true, quietRecoveryBadge: true, explicitInstallerDownload: true, cancellationAndRetry: true, pluginDownloadCancellation: true, pluginBuildCancellation: true, unrelatedBuildPreserved: true, verifiedInstaller: true, pluginReview: true, bulkUpdateReview: true, groupedPluginRows: 4, reviewedHostParts: 4, disabledPreserved: true, draftPreserved: true, geometry, axe: true }));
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
  console.error('Update check failed:', error);
  const page = desktop?.windows().find(view => view.url() === 'ada://app/index.html');
  if (page && await page.evaluate(() => Boolean(window.ada))) console.log(JSON.stringify(await page.evaluate(async () => ({ text: document.body.innerText, updates: await window.ada.updates(), desktop: await window.ada.plugins('desktop').then(value => ({ active: value.state.active, jobs: value.jobs, items: value.installed.map(item => ({ reference: item.reference, origin: item.receipt.origin, integrity: item.integrity })) })) }))));
  throw error;
} finally {
  await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
