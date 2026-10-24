import { ipcMain, type BrowserWindow } from 'electron';
import type { ConversationClient } from './conversation.ts';
import { sandboxDocuments } from './sandbox-views.ts';

export function attachToolkitViews(view: BrowserWindow, client: ConversationClient, guard: (event: Electron.IpcMainInvokeEvent) => void) {
  const documents = sandboxDocuments(view);
  ipcMain.handle('ada:toolkit-view', async (event, application: string, release: string) => {
    guard(event);
    if (typeof application !== 'string' || typeof release !== 'string') throw new Error('Invalid application.');
    const { html } = await client.toolkitView(application, release);
    guard(event);
    if (typeof html !== 'string' || Buffer.byteLength(html) > 2_000_000) throw new Error('Invalid application view.');
    return documents.open(event.sender.id, html);
  });
  ipcMain.handle('ada:toolkit-view-close', (event, url: string) => { guard(event); documents.close(event.sender.id, url); });
  return { attach: (owner: BrowserWindow) => documents.attach(owner) };
}
