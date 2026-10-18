import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { devicesExample, managementExample } from './devices-example.mjs';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';

if (!process.env.ADA_TEST_PACKAGE) await requireDesktopEntry();
const data = await mkdtemp(join(tmpdir(), 'ada-manager-ui-'));
await writeFile(join(data, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: false, port: 43128, peers: [] }));
const packaged = process.env.ADA_TEST_PACKAGE;
const env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: packaged ? resolve(packaged, 'resources/server/node.exe') : process.execPath };
delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: packaged ? resolve(packaged, 'Ada.exe') : resolve('node_modules/electron/dist/electron.exe'), args: [packaged ? resolve(packaged, 'resources/app/main.cjs') : resolve('dist/desktop/main.cjs'), '--ada-server-manager'], env });
try {
  const page = await mainDesktopPage(desktop, 'ada://app/index.html?server-manager');
  await page.getByRole('heading', { name: 'Your network' }).waitFor({ timeout: 30000 });
  const refresh = page.getByRole('button', { name: 'Refresh devices', exact: true });
  assert.equal(await refresh.isEnabled(), true, 'Unpaired devices still support discovery refresh.');
  await refresh.click(); await refresh.waitFor();
  assert.equal(await page.getByRole('button', { name: 'Sync all', exact: true }).count(), 0);
  assert.equal(await page.locator('.device-status i').count(), 0);
  assert.equal(await page.locator('.manager-titlebar img').count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Settings', exact: true }).count(), 1);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
  assert.equal(await page.getByRole('switch').count(), 3);
  await page.getByRole('heading', { name: 'Provider connections', exact: true }).waitFor();
  assert.equal(await page.getByLabel('Serper API key').count(), 0, 'Provider keys belong in the shared model settings.');
  await page.getByRole('heading', { name: 'Move this server', exact: true }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Export home', exact: true }).isDisabled(), true, 'A running server cannot export its home.');
  assert.equal(await page.getByRole('button', { name: 'Import home', exact: true }).isDisabled(), true, 'A running server cannot replace its home.');
  await page.getByRole('button', { name: 'Knowledge', exact: true }).click();
  await page.getByRole('heading', { name: 'Shared knowledge' }).waitFor();
  assert.equal(await page.locator('.knowledge-overview strong').textContent(), '0');
  await page.getByRole('button', { name: 'Devices', exact: true }).click();
  await page.getByRole('heading', { name: 'Your network' }).waitFor();
  await mkdir('artifacts/devices', { recursive: true });
  await page.screenshot({ path: 'artifacts/devices/server-manager.png' });
  await page.setViewportSize({ width: 740, height: 540 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  assert.equal(await page.locator('.manager-main').evaluate(element => element.scrollHeight > element.clientHeight + 1), false, 'The empty network fits the minimum window height.');
  await page.setViewportSize({ width: 900, height: 650 });
  await desktop.evaluate(({ ipcMain }, example) => {
    ipcMain.removeHandler('ada:devices'); ipcMain.handle('ada:devices', () => example.devices);
    ipcMain.removeHandler('ada:management'); ipcMain.handle('ada:management', () => example.management);
    globalThis.managerTestCommands = [];
    ipcMain.removeHandler('ada:device-command'); ipcMain.handle('ada:device-command', (_event, command) => { globalThis.managerTestCommands.push(command); return example.devices; });
  }, { devices: devicesExample, management: managementExample });
  await page.reload();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.querySelector('.device-stats strong')?.textContent.replace(/\D/g, '') === '1284');
  assert.equal(await page.locator('.device-database-size strong').textContent(), '1.3 GB');
  assert.equal(await page.locator('.device-database-size span').textContent(), 'Database');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.device-address').first().textContent(), 'Client and server100.64.0.10');
  assert.equal(await page.locator('.manager-main').evaluate(element => element.scrollHeight > element.clientHeight + 1), false, 'The populated network fits the initial window.');
  await mkdir('docs/images', { recursive: true });
  await page.screenshot({ path: 'docs/images/server-manager.png' });
  await page.setViewportSize({ width: 740, height: 540 });
  assert.equal(await page.locator('.manager-main').evaluate(element => element.scrollHeight > element.clientHeight + 1), false, 'Two paired devices fit the minimum window.');
  await page.screenshot({ path: 'artifacts/devices/server-manager-compact.png' });
  await page.getByRole('button', { name: 'Refresh devices', exact: true }).click();
  await page.getByRole('button', { name: 'Refresh devices', exact: true }).waitFor();
  assert.deepEqual(await desktop.evaluate(() => globalThis.managerTestCommands), [{ action: 'refresh' }]);
  const syncAll = page.getByRole('button', { name: 'Sync all', exact: true });
  await syncAll.click();
  const dialog = page.getByRole('dialog', { name: 'Sync knowledge' }); await dialog.waitFor();
  assert.deepEqual(await desktop.evaluate(() => globalThis.managerTestCommands), [{ action: 'refresh' }], 'Opening the dialog cannot start synchronization.');
  assert.equal(await dialog.locator('.device-sync-targets li').count(), 2);
  await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
  assert.equal(await syncAll.evaluate(element => element === document.activeElement), true, 'Closing the dialog restores focus.');
  await syncAll.click(); await dialog.waitFor();
  await page.screenshot({ path: 'artifacts/devices/server-sync-confirmation.png' });
  await dialog.getByRole('button', { name: 'Sync servers', exact: true }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(await desktop.evaluate(() => globalThis.managerTestCommands), [{ action: 'refresh' }, { action: 'sync', ids: ['laptop', 'office'] }]);
  const peer = page.getByRole('button', { name: /^Laptop/ });
  await peer.hover();
  const summary = await peer.boundingBox(), receipt = await peer.locator('.device-peer-receipt').boundingBox();
  assert.ok(summary && receipt && receipt.y + receipt.height <= summary.y + summary.height - 8, 'The hover area contains the sync receipt with a stable bottom inset.');
  await peer.click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'artifacts/devices/server-peer-hover.png' });
  const syncFixture = structuredClone(devicesExample), startedAt = new Date().toISOString();
  syncFixture.peers[0].state = 'syncing';
  syncFixture.peers[0].progress = {
    outgoing: { id: randomUUID(), phase: 'files', bytes: 1024 ** 2, totalBytes: 2 * 1024 ** 2, totalKnown: true, startedAt, updatedAt: startedAt },
    incoming: { id: randomUUID(), phase: 'applying', bytes: 512 * 1024, totalBytes: 512 * 1024, totalKnown: true, startedAt, updatedAt: startedAt },
  };
  async function showSyncFixture() {
    await desktop.evaluate(({ ipcMain }, value) => {
      ipcMain.removeHandler('ada:devices'); ipcMain.handle('ada:devices', () => value);
      ipcMain.removeHandler('ada:device-command'); ipcMain.handle('ada:device-command', () => value);
    }, syncFixture);
    await page.getByRole('button', { name: 'Refresh devices', exact: true }).click();
  }
  await showSyncFixture();
  const sent = page.getByRole('progressbar', { name: 'Send to Laptop', exact: true });
  const received = page.getByRole('progressbar', { name: 'Receive from Laptop', exact: true });
  await sent.waitFor(); assert.equal(await sent.getAttribute('value'), String(1024 ** 2));
  assert.equal(await sent.getAttribute('max'), String(2 * 1024 ** 2));
  assert.equal(await received.getAttribute('value'), String(512 * 1024));
  assert.match(await page.locator('.device-sync-progress').innerText(), /Other PC is applying knowledge|Applying knowledge/);
  const typography = await page.locator('.device-sync-heading').first().evaluate(element => {
    const own = getComputedStyle(element), other = getComputedStyle(document.querySelector('.device-peer-name strong'));
    return { family: own.fontFamily, size: own.fontSize, neighborFamily: other.fontFamily, neighborSize: other.fontSize };
  });
  assert.equal(typography.family, typography.neighborFamily); assert.equal(typography.size, typography.neighborSize);
  for (const width of [900, 740, 460]) {
    await page.setViewportSize({ width, height: 780 });
    assert.equal(await page.evaluate(() => innerWidth), width);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    assert.equal(await page.locator('.device-sync-progress').evaluate(element => element.scrollWidth > element.clientWidth), false);
    await page.screenshot({ path: `artifacts/devices/sync-progress-${width}.png` });
    if (width === 900) await page.locator('.device-sync-progress').screenshot({ path: 'docs/images/sync-progress.png' });
  }
  syncFixture.peers[0].progress.outgoing.phase = 'preparing';
  syncFixture.peers[0].progress.outgoing.totalKnown = false;
  await showSyncFixture(); assert.equal(await sent.getAttribute('value'), null, 'Unknown totals stay indeterminate.');
  syncFixture.peers[0].progress.outgoing.phase = 'error';
  syncFixture.peers[0].progress.outgoing.error = 'The transfer was interrupted. Ada will retry.';
  await showSyncFixture(); assert.match(await page.locator('.device-sync-progress').innerText(), /interrupted/);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.screenshot({ path: 'artifacts/devices/sync-progress-interrupted.png' });
  console.log(JSON.stringify({ syncProgress: true, bothDirections: true, widths: [900, 740, 460], unknownTotals: true, interrupted: true, typography }));
  console.log('Server manager: real server connection, navigation, settings, knowledge, and narrow layout passed.');
} finally {
  const exited = new Promise(done => { if (desktop.process().exitCode !== null) done(); else desktop.process().once('exit', done); });
  await Promise.race([desktop.evaluate(({ app }) => app.quit()).catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
  const fallback = setTimeout(() => desktop.process().kill(), 5000);
  await exited; clearTimeout(fallback);
  try { const c = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')); await fetch(`http://127.0.0.1:${c.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }); } catch {}
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
