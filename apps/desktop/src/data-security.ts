import { app, ipcMain, BrowserWindow } from 'electron';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { dataSecurityState, prepareDataProtection, recoverDataProtection } from '../../server/src/security/data-protection.ts';
import { spawn } from 'node:child_process';
import type { DataSecurityCommand } from '../../../packages/protocol/src/data-security.ts';
import { ownershipName } from '../../server/src/self-change/engine-handoff.ts';
import { EngineState } from '../../server/src/self-change/engine-state.ts';
import { EnginePackages } from '../../server/src/self-change/engine-packages.ts';
import { RuntimeReleases } from '../../server/src/self-change/releases.ts';
import { readConnection } from './connection.ts';
import { withDraftWriterLock } from '../../server/src/security/configuration-lock.ts';
import { readInstallation } from './installation.ts';

async function stopServer(directory: string) {
  if (!(await readInstallation(directory)).components.server) return;
  const connection = await readConnection(directory).catch(() => null);
  if (!connection) return;
  const response = await fetch(`http://127.0.0.1:${connection.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error('The server could not stop safely. Existing data was preserved.');
}
async function requireSelectedSupport(directory: string) {
  const engines = new EngineState(directory), modules = new RuntimeReleases(directory);
  if ((await engines.handoffs()).some(value => !['committed', 'failed'].includes(value.phase)) || (await engines.status()).changes.some(value => value.status === 'pending') || (await modules.switches()).some(value => !value.result)) throw new Error('Finish or cancel the queued runtime switch before encrypting. Existing work was preserved.');
  const engine = await engines.selection();
  if (engine?.current && (await new EnginePackages(directory).verify(engine.current)).manifest.storageProtection !== 1) throw new Error('Update the selected Ada engine with data protection support before encrypting. Its source and saved work were preserved.');
  const module = await modules.selection();
  if (module?.provisional) throw new Error('Finish the runtime switch before encrypting. Existing work was preserved.');
  if (module?.current && (await new RuntimeReleases(directory).verify(module.current)).release.metadata.storageProtection !== 1) throw new Error('Update the selected Ada runtime with data protection support before encrypting. Its source and saved work were preserved.');
}

export function registerDataSecurity(view: BrowserWindow, directory: string, guard: (event: Electron.IpcMainInvokeEvent) => void, restart: () => Promise<void>) {
  let busy = false;
  ipcMain.handle('ada:data-security', async (event, input?: DataSecurityCommand) => {
    guard(event);
    if (!input) return dataSecurityState(directory);
    if (busy) throw new Error('Wait for data protection to finish.');
    if (!['enable', 'recover', 'change-password'].includes(input.action) || typeof input.password !== 'string') throw new Error('Choose a data protection action.');
    busy = true;
    try {
      if (input.action === 'recover') {
        await stopServer(directory); await recoverDataProtection(directory, input.password);
      } else {
        if (input.action === 'enable') {
          const runtime = join(__dirname, '..', 'plugin-host');
          const metadata = JSON.parse(await readFile(join(runtime, 'runtime.json'), 'utf8'));
          if (metadata.storageProtection !== 1) throw new Error('Install the Ada update with data protection support first.');
          await requireSelectedSupport(directory);
        }
        const prepare = () => prepareDataProtection(directory, input.password, input.currentPassword);
        if (input.action === 'enable' && app.getPath('userData').toLowerCase() !== join(directory, 'desktop').toLowerCase()) await withDraftWriterLock(directory, prepare);
        else await prepare();
        if (input.action === 'enable') await stopServer(directory);
      }
      const result = await dataSecurityState(directory);
      if (input.action !== 'change-password') setTimeout(() => { void restart().catch(() => {}); }, 300);
      return result;
    } finally { input.password = ''; input.currentPassword = ''; busy = false; }
  });
  view.once('closed', () => ipcMain.removeHandler('ada:data-security'));
}

/** Startup runs before the desktop can open or write its saved draft. */
export async function finishDataProtection(directory: string, recoveryUI: boolean, beforeEncryption?: () => void) {
  const state = await dataSecurityState(directory);
  if (state.phase === 'needs-recovery') {
    if (recoveryUI) return;
    throw new Error('Ada needs your master password. Open Ada Server from Start and use Data protection to recover this PC. Existing data was preserved.');
  }
  if (!['pending', 'migrating'].includes(state.phase)) return;
  await requireSelectedSupport(directory); await stopServer(directory);
  const name = await ownershipName(directory, 'coordinator'), until = Date.now() + 30_000;
  let lock: ReturnType<typeof createServer>;
  while (true) {
    lock = createServer(socket => socket.destroy());
    try { await new Promise<void>((accept, reject) => { lock.once('error', reject); lock.listen(name, accept); }); break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE' || Date.now() >= until) throw new Error('Close the other Ada server before encrypting. Existing data was preserved.'); await delay(100); }
  }
  try { beforeEncryption?.(); await encryptWithProgress(directory); }
  finally { await new Promise<void>((accept, reject) => lock.close(error => error ? reject(error) : accept())); }
}

async function encryptWithProgress(directory: string) {
  const runtime = join(__dirname, '..', 'plugin-host');
  const node = join(runtime, 'node.exe');
  const metadata = JSON.parse(await readFile(join(runtime, 'runtime.json'), 'utf8'));
  if (metadata.storageProtection !== 1) throw new Error('This client runtime cannot encrypt local data. Repair the client installation. Existing data was preserved.');
  const keepAlive = () => {};
  app.on('window-all-closed', keepAlive);
  const view = new BrowserWindow({ width: 460, height: 260, resizable: false, show: false, title: 'Encrypting Ada data', autoHideMenuBar: true, backgroundColor: '#0a0a0a', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', event => event.preventDefault());
  view.on('close', event => { event.preventDefault(); view.hide(); });
  let phase = 'Preparing data protection'; const started = Date.now();
  const refresh = () => view.webContents.executeJavaScript(`document.getElementById('phase').textContent=${JSON.stringify(phase)}; document.getElementById('elapsed').textContent=${JSON.stringify(`${Math.floor((Date.now() - started) / 1000)} seconds elapsed`)};`).catch(() => {});
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    await view.loadFile(join(__dirname, 'renderer', 'data-security-progress.html')); view.showInactive();
    timer = setInterval(() => { void refresh(); }, 1000);
    await new Promise<void>((accept, reject) => {
      const child = spawn(node, [join(runtime, 'data-protection-worker.cjs'), directory], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '', failure = '';
      child.stdout.on('data', bytes => {
        output += bytes.toString();
        let end: number;
        while ((end = output.indexOf('\n')) >= 0) {
          const line = output.slice(0, end); output = output.slice(end + 1);
          try { const value = JSON.parse(line); if (typeof value.phase === 'string' && value.phase.length < 200) { phase = value.phase; void refresh(); } } catch { /* Ignore incomplete progress evidence. */ }
        }
        if (output.length > 10_000) child.kill();
      });
      child.stderr.on('data', bytes => { if (failure.length < 4096) failure += bytes.toString(); });
      child.once('error', () => reject(new Error('Ada could not start offline data encryption. Existing data was preserved.')));
      child.once('close', code => code === 0 ? accept() : reject(new Error(failure || 'Data encryption could not finish. Existing data was preserved. Restart Ada to resume.')));
    });
    if ((await dataSecurityState(directory)).phase !== 'encrypted') throw new Error('Encryption did not finish. Existing data was preserved.');
  } finally { if (timer) clearInterval(timer); view.destroy(); app.removeListener('window-all-closed', keepAlive); }
}
