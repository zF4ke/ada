import { _electron as electron } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { devicesExample, managementExample } from './devices-example.mjs';
import { writeInstallation, defaultInstallation } from '../apps/desktop/src/installation.ts';
import { requireDesktopEntry, mainDesktopPage } from './desktop-preflight.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada home transfer UI '));
await writeInstallation(directory, { ...defaultInstallation, serverPaused: true });
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs'), '--ada-server-manager'], env });
try {
  const page = await mainDesktopPage(desktop, 'ada://app/index.html?server-manager');
  page.setDefaultTimeout(15_000);
  await page.waitForURL('ada://app/index.html?server-manager');
  console.log('Disposable server manager opened.');
  await desktop.evaluate(({ ipcMain }, example) => {
    ipcMain.removeHandler('ada:devices'); ipcMain.handle('ada:devices', () => example.devices);
    ipcMain.removeHandler('ada:management'); ipcMain.handle('ada:management', () => example.management);
    ipcMain.removeHandler('ada:home-transfer'); ipcMain.handle('ada:home-transfer', (_event, action, password) => {
      globalThis.homeTransferFixture = { action, password };
      if (password === 'wrong fixture master password') throw new Error('The master password is incorrect or the recovery record is damaged.');
      return { message: 'Disposable UI transfer completed.' };
    });
  }, { devices: devicesExample, management: { ...managementExample, serverRunning: false, encryptedHome: true } });
  await page.reload(); await page.emulateMedia({ reducedMotion: 'reduce' });
  console.log('Home-transfer fixture handlers installed.');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  console.log('Server manager settings opened.');
  await mkdir('artifacts/home-transfer', { recursive: true });
  for (const width of [740, 1000]) {
    await page.setViewportSize({ width, height: 720 });
    await page.getByRole('button', { name: 'Export home', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export this server’s home', exact: true }); await dialog.waitFor();
    const password = dialog.getByLabel('Master password', { exact: true });
    assert.equal(await password.getAttribute('type'), 'password');
    const typography = await password.evaluate(element => { const style = getComputedStyle(element); return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, lineHeight: style.lineHeight }; });
    assert.equal(typography.size, '13px');
    assert.equal(await dialog.evaluate(element => element.scrollWidth > element.clientWidth), false);
    await password.fill('wrong fixture master password');
    await dialog.getByRole('button', { name: 'Choose folder', exact: true }).click();
    await dialog.getByText('The master password is incorrect or the recovery record is damaged.', { exact: true }).waitFor(); assert.equal(await password.inputValue(), '');
    assert.deepEqual(await desktop.evaluate(() => globalThis.homeTransferFixture), { action: 'export', password: 'wrong fixture master password' });
    await password.fill('disposable transfer master password');
    await page.screenshot({ path: `artifacts/home-transfer/export-${width}.png` });
    const audit = await new AxeBuilder({ page }).setLegacyMode().include('.app-dialog').withTags(['wcag2a', 'wcag2aa']).analyze();
    assert.deepEqual(audit.violations.map(rule => rule.id), []);
    await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' });
    await page.getByRole('button', { name: 'Export home', exact: true }).click(); assert.equal(await password.inputValue(), '');
    await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Import home', exact: true }).click();
    const importing = page.getByRole('dialog', { name: 'Import a server’s home', exact: true }); await importing.waitFor();
    await importing.getByLabel('Master password, if the transfer is encrypted', { exact: true }).fill('disposable transfer master password');
    await page.screenshot({ path: `artifacts/home-transfer/import-${width}.png` });
    await importing.getByRole('button', { name: 'Choose transfer', exact: true }).click(); await importing.waitFor({ state: 'detached' });
    assert.deepEqual(await desktop.evaluate(() => globalThis.homeTransferFixture), { action: 'import', password: 'disposable transfer master password' });
  }
  console.log(JSON.stringify({ privatePasswordControls: true, failureClearsPassword: true, cancelClearsPassword: true, typedIpcArguments: true, widths: [740, 1000], accessibility: true }));
} finally { await desktop.close(); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
