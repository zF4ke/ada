import { BrowserWindow, ipcMain } from 'electron';
import { floatingWindow } from './floating-window.ts';
import type { ConversationClient } from './conversation.ts';
import { parseToolkitCommand } from '../../../packages/protocol/src/toolkit.ts';

/** Each window projects one app from the same coordinator. It owns no app data. */
export function attachPinnedWindows(owner: BrowserWindow, client: ConversationClient,
  guardOwner: (event: Electron.IpcMainInvokeEvent) => void, attachView: (view: BrowserWindow) => void, showTasks: () => void) {
  const windows = new Map<string, BrowserWindow>();
  const url = (id: string) => `ada://app/index.html?application=${encodeURIComponent(id)}`;
  const identity = (event: Electron.IpcMainInvokeEvent) => [...windows].find(([id, view]) => !view.isDestroyed() &&
    event.sender === view.webContents && event.senderFrame === view.webContents.mainFrame && event.senderFrame.url === url(id));
  const guard = (event: Electron.IpcMainInvokeEvent) => { const entry = identity(event); if (!entry) throw new Error('Invalid app window.'); return entry; };
  ipcMain.handle('ada:pin-app', async (event, id: string) => {
    guardOwner(event);
    const application = (await client.toolkit()).find(item => item.application === id);
    if (!application) throw new Error('This app is no longer available.');
    const existing = windows.get(id);
    if (existing && !existing.isDestroyed()) { existing.show(); existing.focus(); return; }
    const view = floatingWindow(owner, application.name, 'pinned-preload.cjs');
    windows.set(id, view); attachView(view);
    view.webContents.on('render-process-gone', () => { if (!view.isDestroyed()) void view.loadURL(url(id)); });
    const publish = () => { if (!view.isDestroyed()) view.webContents.send('ada:pinned-change'); };
    client.on('state', publish);
    view.on('closed', () => { client.off('state', publish); windows.delete(id); });
    try { await view.loadURL(url(id)); if (!view.isDestroyed()) { view.show(); view.focus(); } }
    catch (error) { view.destroy(); throw error; }
  });
  ipcMain.handle('ada:pinned-state', async event => {
    const [id] = guard(event);
    return { application: (await client.toolkit()).find(item => item.application === id) ?? null, state: client.state() };
  });
  ipcMain.handle('ada:pinned-action', (event, raw: unknown) => {
    const [id] = guard(event), command = parseToolkitCommand(raw);
    if (command.action.application !== id) throw new Error('This action belongs to another app.');
    return client.runToolkit(command);
  });
  ipcMain.handle('ada:pinned-close', event => { guard(event)[1].close(); });
  ipcMain.handle('ada:pinned-top', (event, top: boolean) => { const [, view] = guard(event); if (typeof top !== 'boolean') throw new Error('Invalid window setting.'); view.setAlwaysOnTop(top); });
  ipcMain.handle('ada:pinned-tasks', event => { guard(event); showTasks(); });
  owner.on('closed', () => { for (const view of windows.values()) if (!view.isDestroyed()) view.destroy(); });
  return { accepts: (event: Electron.IpcMainInvokeEvent) => Boolean(identity(event)) };
}
