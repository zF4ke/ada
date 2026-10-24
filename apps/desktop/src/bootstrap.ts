import { app, dialog, protocol } from 'electron';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { DesktopRuntime } from './runtime-selection.ts';
import { sameRelease } from '../../server/src/self-change/releases.ts';
import { DesktopEngine } from './engine-selection.ts';
import { startBackupCleanup } from './setup/backup-cleanup.ts';
import { readInstallationSync } from './installation.ts';
import { desktopRole } from './launch-role.ts';
import { startBackgroundServer } from './start-server.ts';
import { protectDataDirectory, validateDataDirectory } from '../../server/src/security/data-directory.ts';
import { finishDataProtection } from './data-security.ts';
import { requireStorageProtectionFile } from '../../../packages/security/src/capability.ts';
import { openStartupProgress } from './startup-progress.ts';
import { confirmInstallDesktop, installerBootstrapGate } from './setup/install-recovery.ts';

const isSetup = process.argv.includes('--ada-setup');
const directory = process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Ada');
const isServerStart = process.argv.includes('--ada-server-start');
const role = desktopRole(process.argv, readInstallationSync(directory).components.client);
const isManager = role === 'manager';
if (!isSetup) protocol.registerSchemesAsPrivileged([{ scheme: 'ada', privileges: { standard: true, secure: true, supportFetchAPI: true } }, { scheme: 'ada-toolkit', privileges: { standard: true, secure: true } }]);
if (!isSetup) app.setPath('userData', join(directory, isServerStart ? 'server-start' : isManager ? 'server-manager' : 'desktop'));
const ownsInstance = isSetup || app.requestSingleInstanceLock();

async function boot() {
  await validateDataDirectory(directory);
  const startup = await openStartupProgress();
  try {
    await protectDataDirectory(directory, value => startup.protection(value), startup.signal);
    startup.phase('Checking data protection');
    await requireStorageProtectionFile(directory, join(__dirname, 'desktop.json'));
    await finishDataProtection(directory, isManager, () => startup.hide());
    startup.phase('Checking the installed Ada runtime');
    const engine = new DesktopEngine(directory, role), target = await engine.target();
    if (target) {
      try { await engine.redirect(target); return; }
      catch (error) { console.error(error instanceof Error ? error.message : 'The desktop engine could not restart.'); }
    }
    const runtime = new DesktopRuntime(directory, process.versions.electron!, role);
    const require = createRequire(__filename);
    let selected: Awaited<ReturnType<DesktopRuntime['begin']>> = null;
    try { selected = await runtime.begin(); }
    catch (error) { console.error(error instanceof Error ? error.message : 'Desktop update could not be verified.'); }
    try {
      const installedEntry = role === 'client' ? join(__dirname, 'desktop-entry.cjs') : app.isPackaged ? join(process.resourcesPath, 'manager', 'manager-entry.cjs') : join(__dirname, 'manager-entry.cjs');
      const entry = require(selected?.entry ?? installedEntry) as { desktopReady: Promise<void>; restartDesktop(): Promise<void> };
      await entry.desktopReady; startup.close(); await runtime.ready(); await runtime.report(selected?.reference ?? null);
      await engine.ready();
      if (process.argv.includes('--ada-install-confirm')) {
        const data = process.env.ADA_INSTALL_CONFIRM_DATA, id = process.env.ADA_INSTALL_CONFIRM_ID, nonce = process.env.ADA_INSTALL_CONFIRM_NONCE;
        if (!data || !id || !nonce) throw new Error('Missing installer startup confirmation.');
        await confirmInstallDesktop(data, id, nonce, process.execPath); app.quit(); return;
      }
      if (isServerStart) { app.quit(); return; }
      let checking = false;
      const timer = setInterval(async () => {
        if (checking) return; checking = true;
        try {
          const target = await engine.target();
          if (target) { await engine.redirect(target); return; }
          await engine.report();
          const next = await runtime.selected();
          if (!sameRelease(next?.reference ?? null, selected?.reference ?? null)) await entry.restartDesktop();
        } catch (error) { await runtime.report(selected?.reference ?? null, error instanceof Error ? error.message : 'Desktop update failed.'); }
        finally { checking = false; }
      }, 3000);
      timer.unref(); app.once('before-quit', () => clearInterval(timer));
    } catch (error) {
      if (startup.signal.aborted) return;
      if (selected) {
        await runtime.failed(selected.reference); await runtime.ready();
        await runtime.report(null, error instanceof Error ? error.message : 'Desktop update could not start.');
        app.relaunch(); app.exit(1);
      } else { dialog.showErrorBox('Ada could not open', error instanceof Error ? error.message : 'Startup failed.'); app.quit(); }
    }
  } catch (error) { if (!startup.signal.aborted) throw error; }
  finally { startup.close(); }
}
async function start() {
  const recoveryDirectory = isSetup ? process.env.ADA_SETUP_DATA_DIR ?? directory : directory;
  if (await installerBootstrapGate(recoveryDirectory)) {
    await app.whenReady(); dialog.showErrorBox('Ada Setup is recovering', 'Setup has an unfinished installation. Its retained recovery worker will restore the previous app before Ada can start. Try again after recovery finishes.'); app.quit(); return;
  }
  if (isSetup) { const { openSetup } = await import('./setup/main.ts'); await openSetup(); }
  else if (ownsInstance) {
    void startBackupCleanup(process.execPath, directory).catch(error => console.warn('Ada backup cleanup could not start:', error));
    if (isServerStart && !process.argv.includes('--ada-engine-desktop')) await startBackgroundServer(directory);
    else await boot();
  } else app.quit();
}
void start().catch(error => { dialog.showErrorBox('Ada could not open', error instanceof Error ? error.message : 'Startup failed.'); app.quit(); });
