import { app, dialog, ipcMain, shell, type BrowserWindow } from 'electron';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { readInstallation, writeInstallation } from './installation.ts';
import { readConnection, ensureServer } from './connection.ts';
import type { ManagementSettings } from '../../../packages/protocol/src/devices.ts';
import { assertHomeAvailable } from '../../server/src/home-availability.ts';
import { launchManagerWindow } from './manager-launch.ts';
import { registerDataSecurity } from './data-security.ts';
import { protectedStorageRequired } from '../../../packages/security/src/capability.ts';
import { runHomeTransferWorker } from './home-transfer-worker.ts';

const run = promisify(execFile);
export function launchManager(directory: string) {
  return launchManagerWindow({ directory, executable: process.execPath, packaged: app.isPackaged, appPath: app.getAppPath() });
}
export function registerManagement(view: BrowserWindow, directory: string, guard: (event: Electron.IpcMainInvokeEvent) => void, restart = async () => { app.relaunch(); app.quit(); }) {
  registerDataSecurity(view, directory, guard, restart);
  ipcMain.handle('ada:management', async event => {
    guard(event); const value = await readInstallation(directory);
    const running = value.components.server && !value.serverPaused && await readConnection(directory).then(() => true, () => false);
    const homeTransfer = await readFile(join(directory, 'home-migration.json'), 'utf8').then(text => { const value = JSON.parse(text) as { direction: string; phase: string }; return { direction: value.direction, phase: value.phase }; }).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
    return { ...value.startup, components: value.components, dataDirectory: directory, version: app.getVersion(), serverRunning: Boolean(running), encryptedHome: protectedStorageRequired(directory), ...(homeTransfer ? { homeTransfer } : {}) };
  });
  let transferring = false;
  ipcMain.handle('ada:home-transfer', async (event, action: unknown, password?: string) => {
    guard(event);
    if (!['export', 'import', 'cancel'].includes(action as string)) throw new Error('Choose a home transfer action.');
    if (transferring) throw new Error('Wait for the current home transfer to finish.');
    const installation = await readInstallation(directory);
    if (!installation.components.server || !installation.serverPaused) throw new Error('Stop Ada Server before moving its home.');
    transferring = true;
    try {
      const choice = action === 'cancel' ? undefined : await dialog.showOpenDialog(view, { title: action === 'export' ? 'Save Ada home transfer in this folder' : 'Choose the Ada home transfer folder', properties: ['openDirectory', ...(action === 'export' ? ['createDirectory' as const] : [])] });
      if (choice?.canceled) return null;
      const runtime = app.isPackaged ? join(process.resourcesPath, 'server') : join(__dirname, '..', 'server');
      const node = app.isPackaged ? join(runtime, 'node.exe') : process.env.ADA_NODE_PATH;
      if (!node) throw new Error('The server runtime is unavailable.');
      try {
        const result = await runHomeTransferWorker(node, [join(runtime, 'home-worker.cjs'), directory, action as string, ...(choice ? [choice.filePaths[0]!] : [])], password);
        return JSON.parse(result) as import('../../../packages/protocol/src/devices.ts').HomeTransferResult;
      } catch (error) { throw new Error(error instanceof Error ? error.message : 'The home transfer failed. Existing data was retained; inspect the transfer receipt before retrying.'); }
    } finally { password = undefined; transferring = false; }
  });
  ipcMain.handle('ada:server-power', async (event, running: boolean) => {
    guard(event);
    if (typeof running !== 'boolean') throw new Error('Choose whether to start or stop the server.');
    if (transferring) throw new Error('Wait for the home transfer to finish before starting the server.');
    if (running) await assertHomeAvailable(directory);
    const value = await readInstallation(directory);
    if (!value.components.server) throw new Error('Ada Server is not installed on this PC.');
    await writeInstallation(directory, { ...value, serverPaused: !running });
    if (!running) {
      const target = await readConnection(directory).catch(() => null);
      if (target) {
        try {
          const response = await fetch(`http://127.0.0.1:${target.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) });
          if (!response.ok) throw new Error('The server could not stop safely.');
        } catch (error) { await writeInstallation(directory, value); throw error; }
      }
    } else {
      const runtime = app.isPackaged ? join(process.resourcesPath, 'server') : join(__dirname, '..', 'server');
      const node = app.isPackaged ? join(runtime, 'node.exe') : process.env.ADA_NODE_PATH;
      if (!node) throw new Error('Use npm start to select the development runtime.');
      await ensureServer(directory, node, join(runtime, 'main.cjs'));
    }
  });
  ipcMain.handle('ada:management-configure', async (event, settings: ManagementSettings) => {
    guard(event);
    if (!settings || typeof settings.clientAtLogin !== 'boolean' || typeof settings.serverAtLogin !== 'boolean') throw new Error('Invalid startup settings.');
    const current = await readInstallation(directory);
    if (settings.clientAtLogin && !current.components.client || settings.serverAtLogin && !current.components.server) throw new Error('Install that Ada component before enabling it at login.');
    const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
    for (const [name, enabled, arg] of [['Ada Client', settings.clientAtLogin, '--background'], ['Ada Server', settings.serverAtLogin, '--ada-server-start']] as const) {
      if (enabled) {
        const command = `"${process.execPath}" ${app.isPackaged ? '' : `"${app.getAppPath()}" `}${arg}`;
        await run('reg.exe', ['ADD', key, '/v', name, '/t', 'REG_SZ', '/d', command, '/f'], { windowsHide: true });
      } else await run('reg.exe', ['DELETE', key, '/v', name, '/f'], { windowsHide: true }).catch(error => { if (error.code !== 1) throw error; });
    }
    await writeInstallation(directory, { ...current, startup: settings });
  });
  ipcMain.handle('ada:server-manager', event => { guard(event); return launchManager(directory); });
  ipcMain.handle('ada:reveal-data', async event => { guard(event); await shell.openPath(directory); });
  ipcMain.handle('ada:minimize', event => { guard(event); view.minimize(); });
}
