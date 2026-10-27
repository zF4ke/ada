import { _electron as electron } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'node:http';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { pluginPreviewFixture } from './plugin-preview-fixture.mjs';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada plugins UI ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
let counter = { revision: 0, count: 0 }, stoppedJob, releaseStop, releaseCatalog, catalogReads = 0;
const plugins = await pluginPreviewFixture({ instanceId, acceptInstall: true, cancelJob: async job => { if (job.id === stoppedJob) await new Promise(resolve => { releaseStop = resolve; }); }, action: async (command, states) => {
  if (command.binding.package.id !== 'example.counter') return states[command.binding.package.id];
  if (command.action === 'increment') {
    assert.equal(command.expectedStateRevision, counter.revision); assert.equal(command.arguments.expectedRevision, counter.revision);
    counter = { revision: counter.revision + 1, count: counter.count + 1 };
  }
  return counter;
} });
const counterDirectory = join(directory, 'counter');
await promisify(execFile)(process.execPath, ['docs/examples/plugins/counter/build.mjs', counterDirectory], { windowsHide: true });
const example = await plugins.include(counterDirectory);
const handbook = join(directory, 'handbook'), handbookText = Buffer.from('<h1>Read-only handbook</h1><p>A data-only plugin view.</p>'); await mkdir(handbook);
await writeFile(join(handbook, 'view.html'), handbookText);
await writeFile(join(handbook, 'ada-plugin.json'), JSON.stringify({ ...example.manifest, id: 'example.handbook', name: 'Read-only handbook', description: 'A data-only view without executable entries.', entries: {}, grants: [], state: [], dependencies: {}, files: [{ path: 'view.html', bytes: handbookText.length, sha256: createHash('sha256').update(handbookText).digest('hex') }], contributes: { views: [{ id: 'handbook', title: 'Read-only handbook', kind: 'sandbox', slot: 'settings', path: 'view.html', actions: [] }] } }));
await plugins.include(handbook, false);
for (const [id, name, dependency] of [['example.counter-helper', 'Counter helper', 'example.counter'], ['example.counter-dashboard', 'Counter dashboard', 'example.counter-helper']]) {
  const folder = join(directory, 'synthetic-plugins', id); await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'ada-plugin.json'), JSON.stringify({ ...example.manifest, id, name, author: 'A'.repeat(200), description: 'Synthetic dependent plugin.', entries: {}, grants: [], state: [], dependencies: { [dependency]: '*' }, files: [], contributes: {} }));
  await plugins.include(folder);
}
const server = createServer(async (req, res) => {
  try {
    if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/v1/health') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ version: 1, instanceId })); }
    else if (url.pathname === '/v1/plugins/catalog') {
      for await (const _ of req) { /* Drain this fixture's catalog request. */ }
      const number = ++catalogReads, failure = await new Promise(resolve => { releaseCatalog = resolve; });
      res.writeHead(failure ? 503 : 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(failure ? { message: 'Stale catalog request failed' } : { format: 1, id: 'fixture', packages: [{ id: 'example.catalog', version: '1.0.0', name: number < 3 ? 'Stale catalog package' : 'Current catalog package', description: 'Synthetic catalog package.', url: 'https://example.invalid/package.ada-plugin', sha256: 'a'.repeat(64), bytes: 12 }] }));
    }
    else if (!await plugins.handle(req, res, url)) fixture.handle(req, res, url);
  } catch (error) { res.writeHead(500).end(JSON.stringify({ message: error.message })); }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: 'Keep my plugin test draft', outbox: [], shortcut: 'Control+Alt+Shift+F9', autoHide: false, alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
const until = async check => { const deadline = Date.now() + 20000; while (!await check()) { assert.ok(Date.now() < deadline, 'Expected plugin UI state.'); await new Promise(done => setTimeout(done, 30)); } };
let desktop;
const evidence = resolve('artifacts/plugins-ui'); await mkdir(evidence, { recursive: true });
try {
  desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  const page = await mainDesktopPage(desktop); await backgroundDesktop(desktop);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  await page.evaluate(() => window.ada.setKeepOpen(true));
  const rail = desktop.windows().find(page => page.url().endsWith('?navigation')); assert.ok(rail);
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Plugins', exact: true }).click();
  const library = page.getByRole('region', { name: 'Plugin library', exact: true });
  await library.getByRole('button', { name: 'Google Calendar and Tasks', exact: true }).waitFor();
  const google = library.locator('.plugin-row').filter({ has: page.getByRole('button', { name: 'Google Calendar and Tasks', exact: true }) });
  await until(async () => await google.locator('img.plugin-custom-mark').count() === 1);
  await library.getByRole('button', { name: 'Themes', exact: true }).focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await library.getByRole('button', { name: 'Patches', exact: true }).getAttribute('aria-pressed'), 'true', 'Arrow navigation starts from the focused filter.');
  await page.keyboard.press('Home');
  assert.equal(await library.getByRole('button', { name: 'All', exact: true }).getAttribute('aria-pressed'), 'true');
  const originalPlugin = plugins.library.installed.find(item => item.reference.id === 'ada.discord');
  plugins.library.installed.push({ ...originalPlugin, reference: { ...originalPlugin.reference, version: '1.0.0', digest: 'a'.repeat(64) } });
  await until(async () => await library.locator('.plugin-name').filter({ hasText: /^Discord$/ }).count() === 1);
  const typography = [];
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); view.emit('will-resize'); view.setSize(width, 680); view.emit('resized'); }, width);
    assert.equal(await library.evaluate(element => element.scrollWidth > element.clientWidth + 1), false, 'The plugin library fits the window.');
    typography.push(await library.locator('.plugin-name').first().evaluate(element => { const style = getComputedStyle(element); return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight }; }));
    await page.screenshot({ path: join(evidence, 'library-' + width + '.png'), animations: 'disabled' });
    await google.getByRole('button', { name: 'Settings', exact: true }).click();
    const plugin = library.getByRole('region', { name: 'Google Calendar and Tasks plugin', exact: true });
    await plugin.getByRole('heading', { name: 'Google Calendar and Tasks', exact: true, level: 3 }).waitFor();
    await plugin.getByRole('region', { name: 'Google Calendar connection', exact: true }).waitFor();
    await plugin.getByRole('tab', { name: 'Access', exact: true }).click();
    await plugin.getByRole('heading', { name: 'Access through Ada', exact: true }).waitFor();
    const findings = await new AxeBuilder({ page }).include('.plugin-page').withTags(['wcag2a', 'wcag2aa']).setLegacyMode().analyze();
    assert.deepEqual(findings.violations.map(item => ({ id: item.id, nodes: item.nodes.map(node => node.target) })), []);
    await page.screenshot({ path: join(evidence, 'access-' + width + '.png'), animations: 'disabled' });
    await plugin.getByRole('button', { name: 'Back to plugins', exact: true }).click();
    await until(() => google.getByRole('button', { name: 'Google Calendar and Tasks', exact: true }).evaluate(element => element === document.activeElement));
  }
  assert.ok(typography.every(value => /Segoe UI/.test(value.family) && value.size === '14px' && value.weight === '600'));
  await google.getByRole('switch', { name: 'Enable Google Calendar and Tasks', exact: true }).click();
  await until(() => !plugins.library.state.active.packages.find(item => item.package.id === 'ada.google-calendar').enabled);
  await google.getByRole('button', { name: 'Google Calendar and Tasks', exact: true }).click();
  await library.getByRole('tab', { name: 'Settings', exact: true }).click();
  await library.getByText('Enable this plugin to connect its account and configure its features.', { exact: false }).waitFor();
  await library.getByRole('button', { name: 'Back to plugins', exact: true }).click();
  await page.getByRole('tab', { name: 'AI providers', exact: true }).click();
  assert.equal(await page.getByRole('region', { name: 'Google Calendar connection', exact: true }).count(), 0);
  assert.equal(await page.getByRole('region', { name: 'Discord connection', exact: true }).count(), 0);
  await page.getByRole('tab', { name: 'Plugins', exact: true }).click();
  await google.getByRole('switch', { name: 'Enable Google Calendar and Tasks', exact: true }).click();
  await until(() => plugins.library.state.active.packages.find(item => item.package.id === 'ada.google-calendar').enabled);
  await google.getByRole('button', { name: 'Settings', exact: true }).click();
  await library.getByRole('region', { name: 'Google Calendar connection', exact: true }).waitFor();
  const sharedControls = await page.locator('.plugin-page .text-button').first().evaluate(element => { const style = getComputedStyle(element); return { size: style.fontSize, weight: style.fontWeight }; });
  assert.deepEqual(sharedControls, { size: '14px', weight: '600' }, 'Compiled plugin styles cannot restore an older host control scale.');
  await library.getByRole('button', { name: 'Back to plugins', exact: true }).click();
  await library.getByRole('button', { name: 'Counter example', exact: true }).click();
  const counterView = page.frameLocator('iframe[title="Counter example"]');
  await until(async () => await counterView.locator('#count').textContent() === '0');
  await counterView.getByRole('button', { name: 'Add one', exact: true }).click();
  await until(async () => await counterView.locator('#count').textContent() === '1');
  assert.equal(counter.count, 1, 'A sandboxed plugin control sends one bound action and receives its result.');
  const actionCount = plugins.requests.filter(command => command.kind === 'action' && command.binding.package.id === 'example.counter').length;
  const staleReceipt = await counterView.locator('body').evaluate((_, data) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Missing stale view receipt.')), 5000);
    const receive = event => { if (event.source === parent && event.data?.type === 'ada:plugin-receipt' && event.data.id === data.id) { clearTimeout(timer); window.removeEventListener('message', receive); resolve(event.data); } };
    window.addEventListener('message', receive); parent.postMessage(data, '*');
  }), { type: 'ada:plugin-action', protocol: 1, viewId: 'counter', packageId: example.reference.id, digest: example.reference.digest, generation: -1, id: randomUUID(), action: 'increment', arguments: { expectedRevision: 1 } });
  assert.match(staleReceipt.error, /revision is invalid/);
  assert.equal(plugins.requests.filter(command => command.kind === 'action' && command.binding.package.id === 'example.counter').length, actionCount);
  plugins.library.host.id = randomUUID();
  await library.getByText('The plugin host changed. Return to the library before making changes.', { exact: true }).waitFor();
  assert.equal(await page.locator('iframe[title="Counter example"]').count(), 0, 'A host change detaches its previous bound configuration.');
  await page.screenshot({ path: join(evidence, 'plugin-settings.png'), animations: 'disabled' });
  await library.getByRole('button', { name: 'Back to plugins', exact: true }).click();
  const handbookRow = library.locator('.plugin-row').filter({ has: page.getByRole('button', { name: 'Read-only handbook', exact: true }) });
  await handbookRow.getByRole('switch', { name: 'Enable Read-only handbook', exact: true }).click();
  await until(() => handbookRow.getByRole('switch', { name: 'Enable Read-only handbook', exact: true }).isChecked());
  await handbookRow.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.frameLocator('iframe[title="Read-only handbook"]').getByRole('heading', { name: 'Read-only handbook', exact: true }).waitFor();
  await library.getByRole('button', { name: 'Back to plugins', exact: true }).click();
  await library.getByRole('tab', { name: 'Browse', exact: true }).click();
  await library.getByRole('textbox', { name: 'Catalog URL', exact: true }).fill('https://example.invalid/catalog.json');
  for (const failure of [false, true]) {
    releaseCatalog = undefined;
    await library.getByRole('button', { name: 'Browse catalog', exact: true }).click();
    await until(() => Boolean(releaseCatalog));
    const calls = catalogReads; plugins.library.host.id = randomUUID();
    await until(async () => await library.getByRole('button', { name: 'Browse catalog', exact: true }).isEnabled());
    assert.equal(catalogReads, calls, 'Changing hosts does not replay the old catalog request.');
    releaseCatalog(failure); await page.waitForTimeout(200);
    assert.equal(await library.getByText('Stale catalog package', { exact: true }).count(), 0);
    assert.equal(await library.getByText('Stale catalog request failed', { exact: false }).count(), 0);
  }
  releaseCatalog = undefined; await library.getByRole('button', { name: 'Browse catalog', exact: true }).click();
  await until(() => Boolean(releaseCatalog)); releaseCatalog(false);
  await library.getByRole('heading', { name: 'Current catalog package', exact: true }).waitFor();
  await library.getByRole('tab', { name: 'Installed', exact: true }).click();
  const jobId = randomUUID();
  plugins.library.jobs.push({ id: jobId, kind: 'install', status: 'running', acceptedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), progress: { id: jobId, phase: 'acquiring', bytes: 2048, totalBytes: 8192, at: new Date().toISOString(), detail: 'Synthetic package transfer' } });
  await library.locator('.plugin-operation-slot').getByRole('button', { name: 'Details', exact: true }).click();
  const operations = page.getByRole('dialog', { name: 'Plugin operations', exact: true });
  const transfer = operations.getByRole('progressbar', { name: 'Plugin transfer', exact: true });
  await transfer.waitFor(); assert.equal(await transfer.getAttribute('value'), '2048'); assert.equal(await transfer.getAttribute('max'), '8192');
  plugins.library.jobs[0].status = 'interrupted'; plugins.library.jobs[0].error = 'The previous package worker stopped. No external action was retried.';
  await operations.getByText('The previous package worker stopped. No external action was retried.', { exact: true }).waitFor();
  assert.equal(await operations.locator('.plugin-job progress').count(), 0);
  await operations.getByRole('button', { name: 'Dismiss', exact: true }).click(); await until(() => plugins.library.jobs.length === 0);
  await page.keyboard.press('Escape'); await operations.waitFor({ state: 'detached' });
  const pendingId = randomUUID(), pendingJob = randomUUID();
  plugins.library.state.pending = { id: pendingId, expectedGeneration: plugins.library.state.active.generation, desired: plugins.library.state.active.packages, kind: 'build', status: 'preparing', createdAt: new Date().toISOString() };
  plugins.library.progress = [{ id: pendingId, phase: 'checking', at: new Date().toISOString(), detail: 'Checking plugin compatibility' }];
  plugins.library.jobs.push({ id: pendingJob, pendingId, kind: 'select', status: 'running', acceptedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), progress: plugins.library.progress[0] });
  await library.locator('.plugin-operation-slot').getByRole('button', { name: 'Details', exact: true }).click();
  await operations.getByText('Checking plugin compatibility', { exact: true }).waitFor();
  assert.equal(await operations.getByRole('progressbar').count(), 1, 'A pending composition and its job render as one operation.');
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html').setSize(width, 720), width);
    await page.waitForTimeout(250); await operations.screenshot({ path: join(evidence, 'single-operation-' + width + '.png') });
  }
  plugins.library.state.pending = null; plugins.library.progress = []; plugins.library.jobs = [];
  await page.keyboard.press('Escape'); await operations.waitFor({ state: 'detached' });
  for (const ref of ['', 'release/demo']) {
    await library.getByRole('button', { name: 'Install', exact: true }).click();
    const install = page.getByRole('dialog', { name: 'Install a plugin', exact: true });
    await install.getByRole('combobox', { name: 'Install in', exact: true }).click();
    await install.getByRole('option', { name: 'Ada server', exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await install.getByRole('combobox', { name: 'Install in', exact: true }).waitFor();
    assert.equal(await install.isVisible(), true, 'Closing a select menu keeps its enclosing native dialog open.');
    await install.getByRole('tab', { name: 'Git', exact: true }).click();
    await install.getByRole('textbox', { name: 'Repository URL', exact: true }).fill('https://example.invalid/ada-plugin.git');
    if (ref) await install.getByRole('textbox', { name: 'Branch, tag or commit', exact: true }).fill(ref);
    await install.getByRole('button', { name: 'Install from Git', exact: true }).click(); await install.waitFor({ state: 'detached' });
    const request = plugins.requests.filter(command => command.kind === 'install').at(-1); assert.equal(request.source.ref, ref || 'HEAD'); assert.equal(request.source.commit, undefined);
  }
  stoppedJob = randomUUID(); const unrelatedJob = randomUUID();
  for (const [id, detail] of [[stoppedJob, 'Cancel this transfer'], [unrelatedJob, 'Keep the other transfer']]) plugins.library.jobs.push({ id, kind: 'install', status: 'running', acceptedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), progress: { id, phase: 'acquiring', detail, at: new Date().toISOString() } });
  await library.locator('.plugin-operation-slot').getByRole('button', { name: 'Details', exact: true }).click();
  const cancelling = operations.locator('.plugin-job').filter({ hasText: 'Cancel this transfer' });
  await operations.evaluate(async element => { await Promise.all(element.getAnimations().map(animation => animation.finished.catch(() => undefined))); });
  const stopWidth = (await cancelling.getByRole('button', { name: 'Stop operation', exact: true }).boundingBox()).width;
  await cancelling.getByRole('button', { name: 'Stop operation', exact: true }).click();
  await until(() => Boolean(releaseStop)); await cancelling.getByRole('button', { name: 'Stopping…', exact: true }).waitFor();
  assert.ok(Math.abs((await cancelling.getByRole('button', { name: 'Stopping…', exact: true }).boundingBox()).width - stopWidth) < 1, 'Pending controls preserve their width when their label changes.');
  assert.equal(plugins.library.jobs.find(job => job.id === unrelatedJob).status, 'running');
  releaseStop(); releaseStop = undefined; await until(() => plugins.library.jobs.find(job => job.id === stoppedJob).status === 'cancelled');
  plugins.library.jobs = plugins.library.jobs.filter(job => job.id !== unrelatedJob);
  await page.keyboard.press('Escape'); await operations.waitFor({ state: 'detached' });
  const counterRow = library.locator('.plugin-row').filter({ has: page.getByRole('button', { name: 'Counter example', exact: true }) });
  await counterRow.getByRole('switch', { name: 'Enable Counter example', exact: true }).click();
  const dependencyReview = page.getByRole('dialog', { name: 'Disable Counter example?', exact: true });
  await dependencyReview.getByText('Counter dashboard', { exact: true }).waitFor(); await dependencyReview.getByText('Counter helper', { exact: true }).waitFor();
  assert.ok(plugins.library.state.active.packages.find(item => item.package.id === 'example.counter').enabled);
  await dependencyReview.getByRole('button', { name: 'Disable 3 plugins', exact: true }).click(); await dependencyReview.waitFor({ state: 'detached' });
  await until(() => plugins.library.state.active.packages.filter(item => item.package.id.startsWith('example.counter')).every(item => !item.enabled));
  await library.getByRole('combobox', { name: 'Runs in', exact: true }).click(); await page.getByRole('option', { name: 'Desktop app', exact: true }).click();
  await library.getByRole('button', { name: 'Themes', exact: true }).click();
  const orchid = library.locator('.plugin-row').filter({ has: page.getByRole('button', { name: 'Orchid', exact: true }) });
  await orchid.waitFor();
  const beforePalette = await page.evaluate(async () => (await window.ada.plugins('desktop')).state);
  assert.equal(await orchid.getByRole('switch').count(), 0, 'A palette has a direct selection action instead of a separate enable switch.');
  await orchid.getByRole('button', { name: 'Use theme', exact: true }).click();
  await until(() => page.evaluate(() => document.documentElement.dataset.pluginTheme?.includes('orchid')));
  await orchid.getByRole('button', { name: 'Current', exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(async () => (await window.ada.plugins('desktop')).state), beforePalette, 'Choosing a palette leaves executable selection, grants and composition unchanged.');
  await until(() => rail.evaluate(() => getComputedStyle(document.querySelector('[aria-current=page]')).color === 'rgb(223, 197, 250)'));
  const railColors = await rail.evaluate(() => ({ selected: getComputedStyle(document.querySelector('[aria-current=page]')).color, accent: getComputedStyle(document.documentElement).getPropertyValue('--text-accent').trim(), theme: document.documentElement.dataset.pluginTheme }));
  assert.match(railColors.theme, /orchid/); assert.equal(railColors.selected, 'rgb(223, 197, 250)', 'Orchid reaches the detached rail.');
  await page.screenshot({ path: join(evidence, 'theme-orchid.png'), animations: 'disabled' });
  const paper = library.locator('.plugin-row').filter({ has: page.getByRole('button', { name: 'Paper', exact: true }) });
  await paper.getByRole('button', { name: 'Use theme', exact: true }).click();
  await until(() => page.evaluate(() => document.documentElement.dataset.themeAppearance === 'light'));
  await page.screenshot({ path: join(evidence, 'theme-paper.png'), animations: 'disabled' });
  const paperAudit = await new AxeBuilder({ page }).include('.plugin-library').withTags(['wcag2a', 'wcag2aa']).setLegacyMode().analyze();
  assert.deepEqual(paperAudit.violations.map(item => item.id), []);
  const paletteRoot = join(directory, 'mixed-palette'); await mkdir(paletteRoot);
  const palette = JSON.parse(await readFile('resources/bundled-plugins/theme-orchid/ada-plugin.json', 'utf8'));
  const entry = Buffer.from("throw new Error('Theme selection must not load this module');");
  const mixed = { ...palette, hosts: ['server', 'desktop'], id: 'example.palette-code', name: 'Palette with executable features', version: '1.0.0', entries: { server: 'entry.mjs' }, grants: ['state.write'], files: [{ path: 'entry.mjs', bytes: entry.length, sha256: createHash('sha256').update(entry).digest('hex') }] };
  await writeFile(join(paletteRoot, 'entry.mjs'), entry); await writeFile(join(paletteRoot, 'ada-plugin.json'), JSON.stringify(mixed));
  await page.evaluate(async path => { const state = await window.ada.plugins('desktop'); await window.ada.pluginCommand({ kind: 'install', source: { kind: 'local', path } }, 'desktop', state.host.id); }, paletteRoot);
  await until(() => page.evaluate(async () => (await window.ada.plugins('desktop')).installed.some(item => item.reference.id === 'example.palette-code')));
  const mixedRow = library.locator('.plugin-row').filter({ has: page.getByRole('button', { name: mixed.name, exact: true }) });
  await mixedRow.waitFor();
  const beforeMixed = await page.evaluate(async () => (await window.ada.plugins('desktop')).state);
  await mixedRow.getByRole('button', { name: 'Use theme', exact: true }).click();
  await until(() => page.evaluate(() => document.documentElement.dataset.pluginTheme?.includes('example.palette-code')));
  assert.deepEqual(await page.evaluate(async () => (await window.ada.plugins('desktop')).state), beforeMixed, 'A mixed package palette does not activate code or change grants.');
  assert.equal(await mixedRow.getByRole('switch').isChecked(), false);
  await mixedRow.getByRole('button', { name: 'Details', exact: true }).click();
  await library.getByRole('button', { name: 'Uninstall', exact: true }).click();
  await until(() => page.evaluate(async () => { const theme = await window.ada.theme(); return theme.selection?.package.id === 'example.palette-code' && theme.theme === null && Boolean(theme.error); }));
  await library.getByRole('button', { name: 'Use Ada default', exact: true }).click();
  await until(() => page.evaluate(() => !document.documentElement.dataset.pluginTheme));
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  assert.equal(await page.locator('textarea').first().inputValue(), 'Keep my plugin test draft');

  assert.deepEqual(errors, []);
  await writeFile(join(evidence, 'results.json'), JSON.stringify({ typography, commands: plugins.requests.filter(item => item.kind !== 'library'), errors }, null, 2));
  console.log('Native plugin library, real compiled connections, access, disable/re-enable, progress, job dismissal and cross-window themes passed.');
} finally {
  releaseCatalog?.(true);
  releaseStop?.();
  await desktop?.close(); for (const client of fixture.clients) client.end(); await new Promise(done => server.close(done));
  await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 });
}
