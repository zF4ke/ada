import { ipcMain, protocol, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import type { ConversationClient } from './conversation.ts';

// Generated app HTML has no Electron bridge, network, popups, or parent DOM access.
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts; frame-ancestors ada://app";
export function attachToolkitViews(view: BrowserWindow, client: ConversationClient, guard: (event: Electron.IpcMainInvokeEvent) => void) {
  const documents = new Map<string, string>();
  protocol.handle('ada-toolkit', request => {
    const html = documents.get(request.url);
    if (request.method !== 'GET' || html === undefined) return new Response(null, { status: 404 });
    return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': policy, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  });
  ipcMain.handle('ada:toolkit-view', async (event, application: string, release: string) => {
    guard(event);
    if (typeof application !== 'string' || typeof release !== 'string') throw new Error('Invalid application.');
    const { html } = await client.toolkitView(application, release);
    guard(event);
    if (typeof html !== 'string' || Buffer.byteLength(html) > 2_000_000) throw new Error('Invalid application view.');
    const url = `ada-toolkit://view/${randomUUID()}`; documents.set(url, html); return url;
  });
  ipcMain.handle('ada:toolkit-view-close', (event, url: string) => { guard(event); documents.delete(url); });
  view.webContents.on('will-frame-navigate', event => { if (!event.isMainFrame && !documents.has(event.url)) event.preventDefault(); });
  view.webContents.on('render-process-gone', () => documents.clear());
  view.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) documents.clear(); });
  view.on('closed', () => documents.clear());
}
