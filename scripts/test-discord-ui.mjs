import { _electron as electron } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';
import { pluginPreviewFixture } from './plugin-preview-fixture.mjs';

// Run through native-background-check.mjs. The desktop uses only this disposable HTTP fixture.
await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada Discord UI ')), fixture = productPreviewFixture();
const instanceId = randomUUID(), bearer = randomBytes(32).toString('hex'), pendingConnect = [];
const account = { id: '123456789012345678', username: 'fixture-user', displayName: '<img src=x onerror="window.discordUiInjected=true">', bot: false };
const plugins = await pluginPreviewFixture({ instanceId, action: async (command, states) => {
  const id = command.binding.package.id;
  if (id !== 'ada.discord' || command.action === 'state') return states[id];
  if (command.action === 'connect') return new Promise((resolve, reject) => pendingConnect.push(success => {
    if (!success) { reject(new Error('The fixture rejected this credential.')); return; }
    states[id] = { connected: true, access: 'read-only', account }; resolve(states[id]);
  }));
  if (command.action === 'disconnect') return states[id] = { connected: false, access: 'read-only' };
  throw new Error('Unexpected fixture action.');
} });
const requests = plugins.requests;
const answer = (res, value) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
const server = createServer((req, res) => { void (async () => {
  if (req.headers.authorization !== `Bearer ${bearer}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/v1/health') answer(res, { version: 1, instanceId });
  else if (url.pathname === '/v1/models/search') answer(res, { configured: false });
  else if (!await plugins.handle(req, res, url)) fixture.handle(req, res, url);
})().catch(error => { if (!res.headersSent) res.writeHead(500); res.end(JSON.stringify({ message: error.message })); }); });
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token: bearer, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'));
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], shortcut: 'Control+Alt+Shift+F9', autoHide: false }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
const until = async check => { const deadline = Date.now() + 15_000; while (!await check()) { assert.ok(Date.now() < deadline, 'Expected Discord fixture state.'); await new Promise(done => setTimeout(done, 25)); } };
let desktop;
try {
  const packaged = process.env.ADA_PACKAGE_DIR;
  desktop = await electron.launch({ executablePath: resolve(packaged ? join(packaged, 'Ada.exe') : 'node_modules/electron/dist/electron.exe'), args: [...packaged ? [] : [resolve('dist/desktop/main.cjs')], '--background', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  await desktop.firstWindow(); await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  await backgroundDesktop(desktop);
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html'), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  await page.evaluate(() => window.ada.setKeepOpen(true));
  const rail = desktop.windows().find(page => page.url().endsWith('?navigation')); assert.ok(rail);
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Connections', exact: true }).click();
  const section = page.getByRole('region', { name: 'Discord connection', exact: true });
  await section.getByRole('button', { name: 'Connect Discord', exact: true }).waitFor();
  await until(async () => !await section.getByRole('button', { name: 'Connect Discord', exact: true }).isDisabled());
  assert.ok(requests.some(value => value.kind === 'library')); assert.ok(requests.every(value => value.kind !== 'action' || value.action === 'state'), 'Opening Connections reads package-owned connection state through generic actions.');
  assert.match(await section.innerText(), /Read-only access to DMs, guilds, channels and friends/);
  assert.match(await section.innerText(), /put your account at risk/);
  const providerType = await page.locator('.provider-key-entry input').first().evaluate(element => { const style = getComputedStyle(element); return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight }; });
  const dialog = page.getByRole('dialog', { name: 'Connect Discord', exact: true }), field = dialog.getByLabel('Discord account token', { exact: true });
  const open = async () => { await section.getByRole('button', { name: /Connect Discord|Replace Discord token/ }).click(); await dialog.waitFor(); assert.equal(await field.inputValue(), ''); };
  await open(); assert.equal(await field.getAttribute('type'), 'password');
  await field.fill('fake-ui-token-rejected'); await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await until(() => pendingConnect.length === 1); assert.equal(await field.inputValue(), ''); assert.equal(await field.isDisabled(), true);
  await dialog.getByRole('button', { name: 'Connecting...', exact: true }).waitFor();
  pendingConnect.shift()(false);
  await dialog.getByText('Discord connection failed. Enter your token again to retry.', { exact: true }).waitFor();
  assert.equal(await field.inputValue(), '');
  await field.fill('fake-ui-token-cancelled'); await dialog.getByRole('button', { name: 'Cancel', exact: true }).click(); await dialog.waitFor({ state: 'detached' });
  await open(); await field.fill('fake-ui-token-escape'); await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
  await open(); await field.fill('fake-ui-token-unmount');
  // Settings retains its component between tabs. Reload instead checks actual renderer teardown and reopening.
  await page.reload(); await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  await page.evaluate(() => window.ada.setKeepOpen(true));
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Connections', exact: true }).click();
  await until(async () => !await section.getByRole('button', { name: 'Connect Discord', exact: true }).isDisabled());
  assert.equal((await readFile(join(directory, 'desktop/input.json'), 'utf8')).includes('fake-ui-token-unmount'), false);
  await open();
  await field.fill('fake-ui-token-accepted'); await dialog.getByRole('button', { name: 'Connect', exact: true }).click();
  await until(() => pendingConnect.length === 1); assert.equal(await field.inputValue(), ''); pendingConnect.shift()(true);
  await dialog.waitFor({ state: 'detached' }); await section.getByText(`Connected as ${account.displayName}.`, { exact: true }).waitFor();
  assert.equal(await section.getByText(`Connected as ${account.displayName}.`, { exact: true }).locator('img, script').count(), 0); assert.equal(await page.evaluate(() => window.discordUiInjected), undefined);
  const localState = await page.evaluate(async () => {
    const library = await window.ada.plugins('server'), selected = library.state.active.packages.find(item => item.package.id === 'ada.discord');
    return window.ada.pluginCommand({ kind: 'action', commandId: crypto.randomUUID(), binding: { package: selected.package, generation: library.state.active.generation, grantRevision: selected.grantRevision, releaseDigest: library.state.active.releaseDigest }, action: 'state', arguments: {} }, 'server', library.host.id);
  }); assert.equal(localState.outcome, 'succeeded'); assert.equal('token' in localState.value, false); assert.equal(JSON.stringify(localState).includes('fake-ui-token'), false);
  await mkdir('artifacts/discord-ui', { recursive: true });
  const typography = [];
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); view.emit('will-resize'); view.setSize(width, 580); view.emit('resized'); }, width);
    await until(() => page.evaluate(width => innerWidth === width, width)); await page.waitForTimeout(350);
    await section.scrollIntoViewIfNeeded();
    assert.ok(await section.evaluate(element => element.scrollWidth <= element.clientWidth));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: `artifacts/discord-ui/connected-${width}.png` });
    await open();
    const fieldType = await field.evaluate(element => { const style = getComputedStyle(element); return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight }; });
    assert.deepEqual(fieldType, providerType); assert.equal(fieldType.size, '13px'); typography.push({ width, ...fieldType });
    assert.ok(await dialog.evaluate(element => element.scrollWidth <= element.clientWidth));
    const audit = await new AxeBuilder({ page }).setLegacyMode().include('.app-dialog').withTags(['wcag2a', 'wcag2aa']).analyze(); assert.deepEqual(audit.violations.map(rule => rule.id), []);
    await page.screenshot({ path: `artifacts/discord-ui/connect-${width}.png` });
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    const panelAudit = await new AxeBuilder({ page }).setLegacyMode().include('.model-panel').withTags(['wcag2a', 'wcag2aa']).analyze(); assert.deepEqual(panelAudit.violations.map(rule => rule.id), []);
  }
  await section.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await until(async () => await section.locator('.connection-status').innerText() === 'Not connected');
  assert.equal(await section.getByText(/^Connected as /).count(), 0);
  const changes = requests.filter(value => value.kind === 'action' && value.binding.package.id === 'ada.discord' && value.action !== 'state');
  assert.deepEqual(changes.map(value => value.action), ['connect', 'connect', 'disconnect']);
  assert.deepEqual(changes.filter(value => value.action === 'connect').map(value => value.arguments.token), ['fake-ui-token-rejected', 'fake-ui-token-accepted']);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ productionComponent: true, genericPluginActions: true, preloadIpc: true, localInitialStateOnly: true, fakeCredentialsOnly: true, passwordField: true, submissionCleared: true, cancelEscapeCleared: true, rendererTeardownReopenCleared: true, accountEscaped: true, connectDisconnect: true, accessibility: true, typography, widths: [460, 760] }));
} finally {
  for (const pending of pendingConnect) pending(false);
  await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
