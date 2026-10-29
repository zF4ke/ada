import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import type { DataDirectoryProgress } from '../../server/src/security/data-directory.ts';

const protectionLabels = {
  validating: 'Checking the data folder path',
  waiting: 'Waiting for another Ada process to finish protecting data',
  checking: 'Checking data folder permissions',
  repairing: 'Protecting the data folder and inherited file permissions',
  verifying: 'Verifying data folder permissions',
  complete: 'Data folder permissions verified',
};

/** Visible before protection or update checks, without taking the owner's input focus. */
export async function openStartupProgress() {
  await app.whenReady();
  const background = process.argv.includes('--background');
  const keepAlive = () => {};
  app.on('window-all-closed', keepAlive);
  // A frameless splash. Windows draws its rounded edge and shadow; the page only fills it.
  const view = new BrowserWindow({ width: 360, height: 260, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, frame: false, show: false,
    ...(background ? { x: -30000, y: 0, focusable: false } : {}),
    title: 'Opening Ada', skipTaskbar: false, backgroundColor: '#0a0a0a',
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', event => event.preventDefault());
  let quitting = false;
  const controller = new AbortController();
  view.on('close', event => { if (!quitting) { event.preventDefault(); view.hide(); } });
  let phase = 'Checking data folder permissions';
  const started = Date.now();
  const refresh = () => {
    if (view.isDestroyed()) return;
    const seconds = Math.floor((Date.now() - started) / 1000);
    void view.webContents.executeJavaScript(`document.getElementById('phase').textContent=${JSON.stringify(phase)};document.getElementById('elapsed').textContent=${JSON.stringify(seconds >= 8 ? `${seconds} seconds` : '')};`).catch(() => {});
  };
  let timer: ReturnType<typeof setInterval> | undefined;
  const onQuit = () => { quitting = true; controller.abort(new Error('Ada startup was cancelled.')); if (timer) clearInterval(timer); };
  const close = () => {
    if (timer) clearInterval(timer);
    if (!view.isDestroyed()) view.destroy();
    app.removeListener('window-all-closed', keepAlive);
    app.removeListener('before-quit', onQuit);
  };
  app.once('before-quit', onQuit);
  try {
    await view.loadFile(join(__dirname, 'renderer', 'startup-progress.html'));
    view.showInactive();
    timer = setInterval(refresh, 1000);
    return {
      signal: controller.signal,
      protection(value: DataDirectoryProgress) { phase = protectionLabels[value.stage]; refresh(); },
      phase(value: string) { phase = value; refresh(); },
      hide() { view.hide(); },
      close,
    };
  } catch (error) { close(); throw error; }
}
