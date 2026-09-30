import { app, dialog, protocol } from 'electron';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { DesktopRuntime } from './runtime-selection.ts';
import { sameRelease } from '../../server/src/self-change/releases.ts';
import { DesktopEngine } from './engine-selection.ts';
import { startBackupCleanup } from './setup/backup-cleanup.ts';
import { readInstallationSync } from './installation.ts';

const isSetup = process.argv.includes('--ada-setup');
const directory = process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Ada');
const isServerStart = process.argv.includes('--ada-server-start');
const isManager = process.argv.includes('--ada-server-manager') || !isSetup && !isServerStart && !readInstallationSync(directory).components.client;
if (!isSetup) protocol.registerSchemesAsPrivileged([{ scheme: 'ada', privileges: { standard: true, secure: true, supportFetchAPI: true } }, { scheme: 'ada-toolkit', privileges: { standard: true, secure: true } }]);
if (!isSetup) app.setPath('userData', join(directory, isManager || isServerStart ? 'server-manager' : 'desktop'));
const ownsInstance = isSetup || app.requestSingleInstanceLock();

async function boot() {
  const engine = new DesktopEngine(directory), target = await engine.target();
  if (target) {
    try { await engine.redirect(target); return; }
    catch (error) { console.error(error instanceof Error ? error.message : 'The desktop engine could not restart.'); }
  }
  const runtime = new DesktopRuntime(directory, process.versions.electron!);
  const require = createRequire(__filename);
  let selected: Awaited<ReturnType<DesktopRuntime['begin']>> = null;
  try { selected = await runtime.begin(); }
  catch (error) { console.error(error instanceof Error ? error.message : 'Desktop update could not be verified.'); }
  try {
    const entry = require(selected?.entry ?? join(__dirname, 'desktop-entry.cjs')) as { desktopReady: Promise<void>; restartDesktop(): Promise<void> };
    await entry.desktopReady; await runtime.ready(); await runtime.report(selected?.reference ?? null);
    await engine.ready();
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
    if (selected) {
      await runtime.failed(selected.reference); await runtime.ready();
      await runtime.report(null, error instanceof Error ? error.message : 'Desktop update could not start.');
      app.relaunch(); app.exit(1);
    } else { dialog.showErrorBox('Ada could not open', error instanceof Error ? error.message : 'Startup failed.'); app.quit(); }
  }
}
if (isSetup) void import('./setup/main.ts').then(({ openSetup }) => openSetup());
else if ((isManager || isServerStart) && ownsInstance) void import('./server-manager.ts').then(({ openServerManager }) => openServerManager(directory, isServerStart)).catch(error => { dialog.showErrorBox('Ada Server could not open', error instanceof Error ? error.message : 'Startup failed.'); app.quit(); });
else if (ownsInstance) {
  void startBackupCleanup(process.execPath, directory).catch(error => console.warn('Ada backup cleanup could not start:', error));
  void boot();
}
else app.quit();
