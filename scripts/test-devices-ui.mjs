import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { devicesExample, managementExample } from './devices-example.mjs';

const data = await mkdtemp(join(tmpdir(), 'ada-manager-ui-'));
await writeFile(join(data, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: false, port: 43128, peers: [] }));
const packaged = process.env.ADA_TEST_PACKAGE;
const env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: packaged ? resolve(packaged, 'resources/server/node.exe') : process.execPath };
delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: packaged ? resolve(packaged, 'Ada.exe') : resolve('node_modules/electron/dist/electron.exe'), args: [packaged ? resolve(packaged, 'resources/app/main.cjs') : resolve('dist/desktop/main.cjs'), '--ada-server-manager'], env });
try {
  const page = await desktop.firstWindow();
  await page.getByRole('heading', { name: 'Your network' }).waitFor({ timeout: 30000 });
  assert.equal(await page.locator('.manager-titlebar img').count(), 1);
  assert.equal(await page.getByRole('button', { name: 'Settings', exact: true }).count(), 1);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('heading', { name: 'Settings', exact: true }).waitFor();
  assert.equal(await page.getByRole('switch').count(), 3);
  await page.getByRole('button', { name: 'Knowledge', exact: true }).click();
  await page.getByRole('heading', { name: 'Shared knowledge' }).waitFor();
  assert.equal(await page.locator('.knowledge-overview strong').textContent(), '0');
  await page.getByRole('button', { name: 'Devices', exact: true }).click();
  await page.getByRole('heading', { name: 'Your network' }).waitFor();
  await mkdir('artifacts/devices', { recursive: true });
  await page.screenshot({ path: 'artifacts/devices/server-manager.png' });
  await page.setViewportSize({ width: 740, height: 560 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.setViewportSize({ width: 1040, height: 760 });
  await desktop.evaluate(({ ipcMain }, example) => {
    ipcMain.removeHandler('ada:devices'); ipcMain.handle('ada:devices', () => example.devices);
    ipcMain.removeHandler('ada:management'); ipcMain.handle('ada:management', () => example.management);
  }, { devices: devicesExample, management: managementExample });
  await page.reload();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => document.querySelector('.device-stats strong')?.textContent.replace(/\D/g, '') === '1284');
  await page.waitForTimeout(300);
  await mkdir('docs/images', { recursive: true });
  await page.screenshot({ path: 'docs/images/server-manager.png' });
  console.log('Server manager: real server connection, navigation, settings, knowledge, and narrow layout passed.');
} finally {
  const exited = new Promise(done => { if (desktop.process().exitCode !== null) done(); else desktop.process().once('exit', done); });
  await Promise.race([desktop.evaluate(({ app }) => app.quit()).catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
  const fallback = setTimeout(() => desktop.process().kill(), 5000);
  await exited; clearTimeout(fallback);
  try { const c = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')); await fetch(`http://127.0.0.1:${c.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${c.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }); } catch {}
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}
