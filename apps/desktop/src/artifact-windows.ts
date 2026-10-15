import { BrowserWindow, dialog, ipcMain, nativeImage, screen } from 'electron';
import { basename, dirname, join } from 'node:path';
import { open, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import type { ConversationClient } from './conversation.ts';
import { floatingWindow } from './floating-window.ts';
import { artifactImageWindowSize } from './artifact-image-size.ts';

export function attachArtifactWindows(owner: BrowserWindow, client: ConversationClient, guardOwner: (event: Electron.IpcMainInvokeEvent) => void) {
  ipcMain.handle('ada:read-delivered-file', (event, taskId: string, path: string) => {
    guardOwner(event);
    return client.artifact(taskId, path);
  });
  const windows = new Map<string, { view: BrowserWindow; taskId: string; path: string }>();
  const url = (id: string) => `ada://app/index.html?artifact=${id}`;
  const guard = (event: Electron.IpcMainInvokeEvent) => {
    const entry = [...windows].find(([id, item]) => !item.view.isDestroyed() && event.sender === item.view.webContents && event.senderFrame === item.view.webContents.mainFrame && event.senderFrame.url === url(id));
    if (!entry) throw new Error('Invalid artifact window.'); return entry[1];
  };
  ipcMain.handle('ada:open-artifact', async (event, taskId: string, path: string) => {
    guardOwner(event);
    const artifact = await client.artifact(taskId, path);
    const existing = [...windows.values()].find(item => item.taskId === taskId && item.path === path);
    if (existing) { existing.view.show(); existing.view.focus(); return; }
    const pixels = artifact.mediaType.startsWith('image/') ? nativeImage.createFromBuffer(Buffer.from(artifact.base64, 'base64')) : undefined;
    const size = pixels && !pixels.isEmpty() ? artifactImageWindowSize(pixels.getSize(), screen.getDisplayMatching(owner.getBounds()).workArea) : undefined;
    const id = randomUUID(), view = floatingWindow(owner, basename(path), 'artifact-preload.cjs', size);
    windows.set(id, { view, taskId, path });
    let sequence = client.state().snapshot.sequence;
    const publish = () => { const next = client.state().snapshot.sequence; if (sequence !== next && !view.isDestroyed()) { sequence = next; view.webContents.send('ada:artifact-change'); } };
    client.on('state', publish);
    view.on('closed', () => { client.off('state', publish); windows.delete(id); });
    view.webContents.on('render-process-gone', () => { if (!view.isDestroyed()) void view.loadURL(url(id)); });
    try { await view.loadURL(url(id)); if (!view.isDestroyed()) { view.show(); view.focus(); } }
    catch (error) { view.destroy(); throw error; }
  });
  ipcMain.handle('ada:artifact-data', event => { const item = guard(event); return client.artifact(item.taskId, item.path); });
  ipcMain.handle('ada:artifact-close', event => guard(event).view.close());
  ipcMain.handle('ada:artifact-top', (event, value: boolean) => { const item = guard(event); if (typeof value !== 'boolean') throw new Error('Invalid window setting.'); item.view.setAlwaysOnTop(value); });
  ipcMain.handle('ada:artifact-save', async event => {
    const item = guard(event), selected = await dialog.showSaveDialog(item.view, { title: 'Save a copy', defaultPath: basename(item.path) });
    if (selected.canceled || !selected.filePath) return false;
    guard(event);
    const artifact = await client.artifact(item.taskId, item.path);
    const temporary = join(dirname(selected.filePath), `.ada-export-${randomUUID()}.tmp`);
    try {
      const file = await open(temporary, 'wx');
      try { await file.writeFile(Buffer.from(artifact.base64, 'base64')); await file.sync(); } finally { await file.close(); }
      await rename(temporary, selected.filePath); return true;
    } finally { await unlink(temporary).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }); }
  });
  owner.on('closed', () => { for (const { view } of windows.values()) if (!view.isDestroyed()) view.destroy(); });
}
