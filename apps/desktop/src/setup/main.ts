import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { mkdir, rm, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { promisify } from 'node:util';
import {reviewPreparedPluginBuild,type PreparedPluginInstall} from './plugin-preservation.ts';
import { installAda } from './install.ts';
import { startBackupCleanup } from './backup-cleanup.ts';
import { readInstallation, type Components } from '../installation.ts';
import { inspectSourceUpdate, type SourceUpdateReview } from './source-preservation.ts';
import { prepareMerge } from './merge.ts';
import { SetupMergeRunner } from './merge-runner.ts';
import { mergeProgressReporter } from './merge-progress.ts';
import { PersonalSource } from '../../../server/src/self-change/personal-source.ts';
import { SetupPluginPreparation } from './plugin-upgrade.ts';

const run = promisify(execFile);

export async function openSetup() {
  const source = dirname(process.execPath);
  const data = process.env.ADA_SETUP_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Ada');
  const version = app.getVersion();
  const preparedOffset=process.argv.indexOf('--ada-plugin-prepared');
  let preparedPlugin:PreparedPluginInstall|undefined;
  if(preparedOffset>=0){const namespace=process.argv[preparedOffset+1],pendingId=process.argv[preparedOffset+2],generation=Number(process.argv[preparedOffset+3]);if(namespace!=='plugins'&&namespace!=='desktop-plugins')throw new Error('Invalid prepared plugin namespace.');preparedPlugin={namespace,pendingId:pendingId??'',generation};const verified=await reviewPreparedPluginBuild(data,namespace,preparedPlugin.pendingId,generation);if(join(source,'Ada.exe').toLowerCase()!==verified.executable.toLowerCase())throw new Error('Open the exact verified prepared Setup.');}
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
  let detail: BrowserWindow | undefined;
  let reviewChoice: ((mode: 'replace' | null) => void) | undefined;
  const openDetail = async (panel: 'source' | 'review') => {
    if (detail && !detail.isDestroyed()) { detail.focus(); return; }
    detail = new BrowserWindow({ parent: view, modal: true, width: 680, height: 690, minWidth: 560, minHeight: 500,
      frame: false, resizable: true, show: false, backgroundColor: '#08090a',
      webPreferences: { preload: join(__dirname, 'setup-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
    detail.setMenu(null);
    detail.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    detail.webContents.on('will-navigate', event => event.preventDefault());
    detail.on('close', event => { if (working) event.preventDefault(); });
    detail.on('closed', () => { detail = undefined; reviewChoice?.(null); reviewChoice = undefined; });
    await detail.loadFile(join(__dirname, 'setup', 'index.html'), { query: { version, panel } });
    if (process.env.ADA_SETUP_TEST !== '1') detail.show();
  };
  ipcMain.handle('setup:source-open', () => { if (!working) return openDetail('source'); });
  ipcMain.handle('setup:review-open', async () => {
    if (working || installed || !sourceReview || sourceReview.integrated || detail) return null;
    const result = new Promise<'replace' | null>(resolve => { reviewChoice = resolve; });
    await openDetail('review');
    return result;
  });
  ipcMain.handle('setup:review-choice', (event, mode) => {
    if (event.sender !== detail?.webContents || working || mode !== 'replace') return;
    reviewChoice?.('replace'); reviewChoice = undefined; detail?.close();
  });
  const personalSource = new PersonalSource(data);
  const mergeRunner = new SetupMergeRunner(source, data);
  const pluginPreparation = new SetupPluginPreparation(source, data);
  const preparingPlugins = async () => ['checking', 'building'].includes((await pluginPreparation.state())?.status ?? '');
  ipcMain.handle('setup:plugin-prepare', async () => {
    if (working || installed || !sourceReview) throw new Error('Review the update before preparing a compatible build.');
    const installation = await readInstallation(data);
    return pluginPreparation.start(installation.components.server ? 'plugins' : 'desktop-plugins');
  });
  ipcMain.handle('setup:plugin-status', () => pluginPreparation.state());
  ipcMain.handle('setup:plugin-cancel', () => pluginPreparation.cancel());
  ipcMain.handle('setup:plugin-review', async () => {
    if (working || installed) throw new Error('Finish the current setup operation first.');
    const state = await pluginPreparation.state();
    if (state?.status !== 'ready' || !state.prepared) throw new Error('Wait for a verified compatible build before reviewing it.');
    const value = state.prepared;
    const prepared = await reviewPreparedPluginBuild(data, value.namespace, value.pendingId, value.generation);
    const child = spawn(prepared.executable, prepared.args, { cwd: dirname(prepared.executable), env: prepared.environment, detached: true, stdio: 'ignore', windowsHide: false });
    await new Promise<void>((accept, reject) => { child.once('spawn', accept); child.once('error', reject); });
    child.unref(); app.quit();
  });
  ipcMain.handle('setup:merge-status', async () => {
    try { return { ok: true, ...await mergeRunner.status() }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'The merge status is unavailable.' }; }
  });
  ipcMain.handle('setup:merge-open', () => {
    try { mergeRunner.open(); return { ok: true }; }
    catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'The merge workspace could not open.' }; }
  });
  ipcMain.handle('setup:merge-stop', () => mergeRunner.stop());
  ipcMain.handle('setup:personal-source', async (_event, input) => {
    try {
      if (input !== undefined && working) return { ok: false, error: 'Setup is installing Ada. Your source settings can be saved when it finishes.' };
      return { ok: true, value: await (input === undefined ? personalSource.state() : personalSource.command(input)) };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Source settings could not be read.' }; }
  });
  ipcMain.handle('setup:create-fork-page', () => shell.openExternal('https://github.com/zF4ke/ada/fork'));
  ipcMain.handle('setup:components', async () => {
    const present = await stat(join(data, 'app', 'Ada.exe')).then(() => true, () => false);
    const installation = await readInstallation(data);
    sourceReview = await inspectSourceUpdate(source, data,preparedPlugin);
    return { installed: present, components: preparedPlugin?.namespace==='desktop-plugins'?{client:true,server:false}:present ? installation.components : { client: true, server: true }, sourceReview };
  });
  view.on('close', event => { if (working) event.preventDefault(); });
  ipcMain.handle('setup:minimize', event => BrowserWindow.fromWebContents(event.sender)?.minimize());
  ipcMain.handle('setup:merge', async () => {
    if (working || installed || !sourceReview) return { ok: false, error: 'Review the update choices before requesting a merge.' };
    if (await preparingPlugins()) return { ok: false, error: 'Wait for the compatible build, or cancel it before asking Ada to repair a conflict.' };
    working = true;
    const report = mergeProgressReporter(value => { if (detail && !detail.isDestroyed()) detail.webContents.send('setup:merge-progress', value); });
    try {
      const staged = await prepareMerge(source, data, sourceReview, report);
      await mergeRunner.start(join(staged.path, 'merge-home'), report);
      report({ stage: 'task', label: 'Checking the selected model and merge task' });
      const result = await mergeRunner.merge(staged.command);
      return { ok: true, ...result };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'The merge could not be prepared.' }; }
    finally { working = false; }
  });
  ipcMain.handle('setup:close', event => { if (event.sender === detail?.webContents) detail.close(); else if (!working) app.quit(); });
  ipcMain.handle('setup:open', () => {
    if (!installed) return;
    view.hide();
    spawn(join(target, 'Ada.exe'), components.client ? ['--show-after-setup'] : ['--ada-server-manager'], { cwd: target, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    if (components.server && components.client) spawn(join(target, 'Ada.exe'), ['--ada-server-start'], { cwd: target, detached: true, stdio: 'ignore', windowsHide: true }).unref();
    app.quit();
  });
  ipcMain.handle('setup:install', async (_event, updates?: Components, mode: 'preserve' | 'replace' = 'preserve') => {
    if (working || installed) return { ok: false, error: 'Setup is already running.' };
    if (await preparingPlugins()) return { ok: false, error: 'Wait for the compatible build, or cancel preparation before installing.' };
    if (!sourceReview || !['preserve', 'replace'].includes(mode)) return { ok: false, error: 'Review the update choices before installing.' };
    working = true;
    try {
      await mergeRunner.stop();
      if(preparedPlugin?.namespace==='desktop-plugins'&&(!updates?.client||updates.server))throw new Error('This prepared desktop composition can update only this PC client. It cannot administer a connected server.');
      const result = await installAda(source, data, (percent, label) => view.webContents.send('setup:progress', { percent, label }), updates,
        mode === 'replace' ? { mode, reviewed: sourceReview } : { mode, reviewed: sourceReview, ...(preparedPlugin ? { prepared: preparedPlugin } : {}) });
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
      if (result.backup&&!('retainBackup'in result&&result.retainBackup)) {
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
  let preparationClosed = false, preparationClosing = false;
  app.on('before-quit', event => {
    if (preparationClosed) return;
    event.preventDefault();
    if (preparationClosing) return;
    preparationClosing = true;
    void Promise.all([pluginPreparation.close(), mergeRunner.stop()]).then(() => { preparationClosed = true; app.quit(); }, error => {
      preparationClosing = false; console.error('Setup could not finish closing preparation:', error);
    });
  });
  app.once('will-quit', () => { void rm(setupData, { recursive: true, force: true }).catch(() => {}); });
}
