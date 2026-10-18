import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { promisify } from 'node:util';
import { installAda } from './install.ts';
import { startBackupCleanup } from './backup-cleanup.ts';
import { readInstallation, type Components } from '../installation.ts';
import { inspectSourceUpdate, type SourceUpdateReview } from './source-preservation.ts';
import { prepareMerge, sendMergeRequest } from './merge.ts';
import { PersonalSource } from '../../../server/src/self-change/personal-source.ts';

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
    backgroundColor: '#08090a', icon: join(source, 'resources', 'app', 'assets', 'ada.ico'),
    webPreferences: {
      preload: join(__dirname, 'setup-preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
    },
  });
  view.setMenu(null);
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', event => event.preventDefault());
  let working = false;
  let installed = false;
  let target = '';
  let components: Components = { client: true, server: true };
  let sourceReview: SourceUpdateReview | undefined;
  const personalSource = new PersonalSource(data);
  ipcMain.handle('setup:personal-source', (_event, input) => {
    if (working || installed) throw new Error('Finish the current setup operation first.');
    return input === undefined ? personalSource.state() : personalSource.command(input);
  });
  ipcMain.handle('setup:create-fork-page', () => shell.openExternal('https://github.com/zF4ke/ada/fork'));
  ipcMain.handle('setup:components', async () => {
    const present = await stat(join(data, 'app', 'Ada.exe')).then(() => true, () => false);
    const installation = await readInstallation(data);
    sourceReview = await inspectSourceUpdate(source, data);
    return { installed: present, components: present ? installation.components : { client: true, server: true }, sourceReview };
  });
  view.on('close', event => { if (working) event.preventDefault(); });
  ipcMain.handle('setup:minimize', () => view.minimize());
  ipcMain.handle('setup:merge', async () => {
    if (working || installed || !sourceReview) return { ok: false, error: 'Review the update choices before requesting a merge.' };
    working = true;
    try {
      const staged = await prepareMerge(source, data, sourceReview);
      const result = await sendMergeRequest(data, staged.command);
      return { ok: true, ...result };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'The merge could not be prepared.' }; }
    finally { working = false; }
  });
  ipcMain.handle('setup:close', () => { if (!working) app.quit(); });
  ipcMain.handle('setup:open', () => {
    if (!installed) return;
    view.hide();
    spawn(join(target, 'Ada.exe'), components.client ? ['--show-after-setup'] : ['--ada-server-manager'], { cwd: target, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    if (components.server && components.client) spawn(join(target, 'Ada.exe'), ['--ada-server-start'], { cwd: target, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    app.quit();
  });
  ipcMain.handle('setup:install', async (_event, updates?: Components, mode: 'preserve' | 'replace' = 'preserve') => {
    if (working || installed) return { ok: false, error: 'Setup is already running.' };
    if (!sourceReview || !['preserve', 'replace'].includes(mode)) return { ok: false, error: 'Review the update choices before installing.' };
    working = true;
    try {
      const result = await installAda(source, data, (percent, label) => view.webContents.send('setup:progress', { percent, label }), updates,
        mode === 'replace' ? { mode, reviewed: sourceReview } : { mode });
      target = result.target;
      components = result.components;
      if (process.env.ADA_SETUP_TEST !== '1' || !process.env.ADA_SETUP_DATA_DIR) {
        const exe = join(target, 'Ada.exe');
        const start = join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Ada');
        await mkdir(start, { recursive: true });
        if (components.client && !shell.writeShortcutLink(join(start, 'Ada.lnk'), { target: exe, cwd: target, icon: exe, iconIndex: 0, appUserModelId: 'Ada.Desktop' })) throw new Error('Could not create the Start menu shortcut.');
        if (components.server && !shell.writeShortcutLink(join(start, 'Ada Server.lnk'), { target: exe, args: '--ada-server-manager', cwd: target, icon: exe })) throw new Error('Could not create the server shortcut.');
        if (!shell.writeShortcutLink(join(start, 'Uninstall Ada.lnk'), { target: join(target, 'Uninstall.exe') })) throw new Error('Could not create the uninstall shortcut.');
        if (components.client && !shell.writeShortcutLink(join(app.getPath('desktop'), 'Ada.lnk'), { target: exe, cwd: target, icon: exe, iconIndex: 0, appUserModelId: 'Ada.Desktop' })) throw new Error('Could not create the desktop shortcut.');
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
      return { ok: true, restartRequired: result.restartRequired, components: result.components };
    } catch (error) {
      console.error('Ada setup:', error);
      const message = error instanceof Error ? error.message : 'Installation failed.';
      const copyError = (error as NodeJS.ErrnoException).code === 'ENOENT' || message.includes('ENOENT');
      return { ok: false, error: copyError ? "Ada's files could not be copied. Download Setup again and retry." : message };
    } finally { working = false; }
  });
  await view.loadFile(join(__dirname, 'setup', 'index.html'), { query: { version } });
  if (process.env.ADA_SETUP_TEST !== '1') view.show();
  app.on('window-all-closed', () => app.quit());
  app.once('will-quit', () => { void rm(setupData, { recursive: true, force: true }).catch(() => {}); });
}
