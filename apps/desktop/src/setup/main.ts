import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { mkdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { promisify } from 'node:util';
import { installAda } from './install.ts';
import { startBackupCleanup } from './backup-cleanup.ts';

const run = promisify(execFile);

export async function openSetup() {
  const source = dirname(process.execPath);
  const data = process.env.ADA_SETUP_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Ada');
  const version = app.getVersion();
  const setupData = join(app.getPath('temp'), `ada-setup-${process.pid}`);
  await mkdir(setupData, { recursive: true });
  app.setPath('userData', setupData);
  await app.whenReady();
  const view = new BrowserWindow({
    width: 700, height: 650, minWidth: 620, minHeight: 590,
    frame: false, resizable: false, center: true, show: false,
    backgroundColor: '#071619', icon: join(source, 'resources', 'app', 'assets', 'ada.ico'),
    webPreferences: {
      preload: join(__dirname, 'setup-preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  view.setMenu(null);
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', event => event.preventDefault());
  await view.loadFile(join(__dirname, 'setup', 'index.html'), { query: { version } });
  if (process.env.ADA_SETUP_TEST !== '1') view.show();
  let working = false;
  let installed = false;
  let target = '';
  view.on('close', event => { if (working) event.preventDefault(); });
  ipcMain.handle('setup:minimize', () => view.minimize());
  ipcMain.handle('setup:close', () => { if (!working) app.quit(); });
  ipcMain.handle('setup:open', () => {
    if (!installed) return;
    view.hide();
    spawn(join(target, 'Ada.exe'), ['--show-after-setup'], { cwd: target, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    app.quit();
  });
  ipcMain.handle('setup:install', async () => {
    if (working || installed) return { ok: false, error: 'Setup is already running.' };
    working = true;
    try {
      const result = await installAda(source, data, (percent, label) => view.webContents.send('setup:progress', { percent, label }));
      target = result.target;
      if (process.env.ADA_SETUP_TEST !== '1' || !process.env.ADA_SETUP_DATA_DIR) {
        const exe = join(target, 'Ada.exe');
        const start = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Ada');
        await mkdir(start, { recursive: true });
        if (!shell.writeShortcutLink(join(start, 'Ada.lnk'), { target: exe, cwd: target, icon: exe })) throw new Error('Could not create the Start menu shortcut.');
        if (!shell.writeShortcutLink(join(start, 'Uninstall Ada.lnk'), { target: join(target, 'Uninstall.exe') })) throw new Error('Could not create the uninstall shortcut.');
        if (!shell.writeShortcutLink(join(app.getPath('desktop'), 'Ada.lnk'), { target: exe, cwd: target, icon: exe })) throw new Error('Could not create the desktop shortcut.');
        const key = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Ada';
        for (const [name, value] of Object.entries({ DisplayName: `Ada ${version}`, UninstallString: join(target, 'Uninstall.exe'), InstallLocation: target, DisplayIcon: exe, DisplayVersion: version, Publisher: 'Ada', NoModify: '1', NoRepair: '1' })) {
          await run('reg.exe', ['ADD', key, '/v', name, '/t', 'REG_SZ', '/d', value, '/f'], { windowsHide: true });
        }
      }
      installed = true;
      if (result.backup) {
        try {
          if (process.env.ADA_SETUP_TEST === '1' && process.env.ADA_SETUP_DATA_DIR && process.env.ADA_SETUP_TEST_BACKUP_BUSY === '1') {
            throw Object.assign(new Error('EBUSY: resource busy or locked, rmdir previous app'), { code: 'EBUSY' });
          }
          await rm(result.backup, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
        } catch (error) {
          console.warn('Ada installed; previous app backup remains:', error);
        }
      }
      await startBackupCleanup(join(target, 'Ada.exe'), data).catch(error => console.warn('Ada backup cleanup could not start:', error));
      view.webContents.send('setup:progress', { percent: 100, label: 'Ada is ready' });
      return { ok: true, restartRequired: result.restartRequired };
    } catch (error) {
      console.error('Ada setup:', error);
      const message = error instanceof Error ? error.message : 'Installation failed.';
      const copyError = (error as NodeJS.ErrnoException).code === 'ENOENT' || message.includes('ENOENT');
      return { ok: false, error: copyError ? "Ada's files could not be copied. Download Setup again and retry." : message };
    } finally { working = false; }
  });
  app.on('window-all-closed', () => app.quit());
  app.once('will-quit', () => { void rm(setupData, { recursive: true, force: true }).catch(() => {}); });
}
