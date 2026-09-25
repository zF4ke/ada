import { ipcMain, protocol, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';
import type { ConversationClient } from './conversation.ts';

// Generated app HTML has no Electron bridge, network, popups, or parent DOM access.
const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts; frame-ancestors ada://app";
export function attachToolkitViews(view: BrowserWindow, client: ConversationClient, guard: (event: Electron.IpcMainInvokeEvent) => void) {
  const documents = new Map<string, { html: string; owner: number }>();
  protocol.handle('ada-toolkit', request => {
    const document = documents.get(request.url);
    if (request.method !== 'GET' || document === undefined) return new Response(null, { status: 404 });
    return new Response(document.html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': policy, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  });
  ipcMain.handle('ada:toolkit-view', async (event, application: string, release: string) => {
    guard(event);
    if (typeof application !== 'string' || typeof release !== 'string') throw new Error('Invalid application.');
    const { html } = await client.toolkitView(application, release);
    guard(event);
    if (typeof html !== 'string' || Buffer.byteLength(html) > 2_000_000) throw new Error('Invalid application view.');
    const url = `ada-toolkit://view/${randomUUID()}`; documents.set(url, { html, owner: event.sender.id }); return url;
  });
  ipcMain.handle('ada:toolkit-view-close', (event, url: string) => { guard(event); if (documents.get(url)?.owner === event.sender.id) documents.delete(url); });
  const attach = (owner: BrowserWindow) => {
    const id = owner.webContents.id;
    const clear = () => { for (const [url, document] of documents) if (document.owner === id) documents.delete(url); };
    owner.webContents.on('will-frame-navigate', event => { if (!event.isMainFrame && documents.get(event.url)?.owner !== id) event.preventDefault(); });
    owner.webContents.on('render-process-gone', clear);
    owner.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) clear(); });
    owner.on('closed', clear);
  };
  attach(view); return { attach };
}
