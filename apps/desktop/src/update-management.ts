import { app, BrowserWindow, ipcMain } from 'electron';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import type { registerPluginManagement } from './plugin-management.ts';
import type { UpdateState } from '../../../packages/protocol/src/updates.ts';
import { UpdateService } from './updates/service.ts';
import { GitHubReleaseClient } from './updates/github.ts';

export async function registerUpdates(parent: BrowserWindow, directory: string, plugins: Awaited<ReturnType<typeof registerPluginManagement>>, guard: (event: Electron.IpcMainInvokeEvent) => void, changed: (state: UpdateState) => void) {
  const metadata = JSON.parse(await readFile(join(__dirname, 'desktop.json'), 'utf8')) as { build: { version: string } };
  const updates = new UpdateService({ version: metadata.build.version, directory, library: plugins.library, catalog: plugins.catalog, command: plugins.command,
    updateTheme: (previous, next) => plugins.themes.replacePackage(previous, next),
    github: new GitHubReleaseClient({ directory, runtimeDirectory: join(__dirname, '..', 'plugin-host') }),
    publish: state => { if (!parent.isDestroyed()) parent.webContents.send('ada:updates-change', state); changed(state); },
    launch: async path => {
      const child = spawn(path, [], { detached: true, stdio: 'ignore', windowsHide: true });
      await new Promise<void>((done, reject) => { child.once('spawn', done); child.once('error', reject); }); child.unref();
    },
  });
  await updates.initialize();
  ipcMain.handle('ada:updates', event => { guard(event); return updates.state(); });
  ipcMain.handle('ada:updates-check', event => { guard(event); return updates.check(); });
  ipcMain.handle('ada:updates-configure', (event, settings: unknown) => { guard(event); return updates.configure(settings); });
  ipcMain.handle('ada:updates-download', event => { guard(event); return updates.downloadAda(); });
  ipcMain.handle('ada:updates-cancel-download', event => { guard(event); return updates.cancelAdaDownload(); });
  ipcMain.handle('ada:updates-cancel', (event, id: unknown) => { guard(event); if (id !== undefined && (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id))) throw new Error('Choose the current update operation.'); return updates.cancelUpdate(id as string | undefined); });
  ipcMain.handle('ada:updates-open', event => { guard(event); return updates.openAdaSetup(); });
  const identity = (raw: unknown) => { if (typeof raw !== 'string' || !/^[a-f0-9-]{36}$/.test(raw)) throw new Error('Review the current update first.'); return raw; };
  ipcMain.handle('ada:updates-plugin-prepare', (event, id: unknown) => { guard(event); return updates.preparePlugin(identity(id)); });
  ipcMain.handle('ada:updates-plugin-apply', (event, id: unknown) => { guard(event); return updates.applyPlugin(identity(id)); });
  ipcMain.handle('ada:updates-plugins-prepare', (event, ids: unknown) => {
    guard(event);
    if (!Array.isArray(ids) || !ids.length || ids.length > 512) throw new Error('Choose the current plugin updates.');
    return updates.preparePlugins(ids.map(identity));
  });
  ipcMain.handle('ada:updates-plugins-apply', (event, id: unknown) => { guard(event); return updates.applyPlugins(identity(id)); });
  if (app.isPackaged && !process.env.ADA_CHECK_DESKTOP && !process.env.ADA_EVALUATION) updates.start();
  return updates;
}
