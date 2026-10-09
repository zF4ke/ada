import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { devicesExample } from './devices-example.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';

if (!process.env.ADA_TEST_PACKAGE) await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada manager launch '));
await writeFile(join(directory, 'installation.json'), JSON.stringify({ version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false }, serverPaused: true }));
const packaged = process.env.ADA_TEST_PACKAGE;
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath };
delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: resolve(packaged ? join(packaged, 'Ada.exe') : 'node_modules/electron/dist/electron.exe'), args: [...(packaged ? [] : [resolve('dist/desktop/main.cjs')]), '--show-after-setup'], env });
let managerPid;
const powershell = command => execFileSync('powershell.exe', ['-NoProfile', '-Command', command], { encoding: 'utf8', windowsHide: true }).trim();
try {
  await desktop.firstWindow();
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html')?.show());
  const deadline = Date.now() + 20_000;
  let page;
  while (!page && Date.now() < deadline) {
    page = desktop.windows().find(window => window.url() === 'ada://app/index.html');
    if (!page) await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok(page, 'The client window loads separately from the navigation rail.');
  await page.waitForFunction(() => Boolean(window.ada));
  await page.getByRole('button', { name: 'Keep Ada open while using other windows', exact: true }).click();
  await desktop.evaluate(({ ipcMain }, value) => { ipcMain.removeHandler('ada:devices'); ipcMain.handle('ada:devices', () => value); }, devicesExample);
  await page.evaluate(() => window.ada.navigate('devices'));
  const open = page.getByRole('button', { name: 'Open server manager', exact: true });
  await open.waitFor();
  const parentPid = await desktop.evaluate(() => process.pid);
  await open.click();
  await open.waitFor({ timeout: 25_000 });
  const raw = powershell(`Get-CimInstance Win32_Process -Filter "ParentProcessId = ${parentPid}" | Where-Object CommandLine -Like '*--ada-server-manager*' | Select-Object ProcessId | ConvertTo-Json -Compress`);
  const children = raw ? JSON.parse(raw) : [];
  const managers = Array.isArray(children) ? children : [children];
  assert.equal(managers.length, 1, 'The actual client button starts exactly one manager process.');
  managerPid = managers[0].ProcessId;
  const visible = JSON.parse(powershell(`Get-Process -Id ${managerPid} | Select-Object MainWindowTitle,MainWindowHandle | ConvertTo-Json -Compress`));
  assert.equal(visible.MainWindowTitle, 'Ada Server');
  assert.notEqual(visible.MainWindowHandle, 0, 'A process alone is not a visible manager window.');
  await open.click(); await open.waitFor({ timeout: 25_000 });
  const count = powershell(`@(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${parentPid}" | Where-Object CommandLine -Like '*--ada-server-manager*').Count`);
  assert.equal(count, '1', 'Opening again focuses the existing manager.');
  await desktop.evaluate(({ ipcMain }) => { ipcMain.removeHandler('ada:server-manager'); ipcMain.handle('ada:server-manager', () => { throw new Error('Test manager launch failure.'); }); });
  await open.click();
  await page.getByText(/Test manager launch failure/).waitFor();
  await page.waitForTimeout(3200);
  assert.equal(await page.getByText(/Test manager launch failure/).isVisible(), true, 'Device polling does not erase the launch failure.');
  await mkdir('artifacts/devices', { recursive: true });
  await page.screenshot({ path: 'artifacts/devices/manager-launch-failure.png' });
  console.log('Client launch opens a visible native manager, reuses the window, and retains actionable failures.');
} finally {
  if (managerPid) powershell(`$window = Get-Process -Id ${managerPid} -ErrorAction SilentlyContinue; if ($window) { [void]$window.CloseMainWindow(); Wait-Process -Id ${managerPid} -Timeout 10 -ErrorAction SilentlyContinue }`);
  await desktop.close();
  await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
