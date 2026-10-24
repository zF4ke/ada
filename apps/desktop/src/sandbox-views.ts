import { protocol, type BrowserWindow } from 'electron';
import { randomUUID } from 'node:crypto';

const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; sandbox allow-scripts; frame-ancestors ada://app";

/** Toolkit and plugin HTML share one opaque, network-free document host. */
class SandboxDocuments {
  private readonly documents = new Map<string, { html: string; owner: number }>();
  private readonly owners = new Set<number>();
  constructor() {
    protocol.handle('ada-toolkit', request => {
      const document = this.documents.get(request.url);
      if (request.method !== 'GET' || !document) return new Response(null, { status: 404 });
      return new Response(document.html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': policy, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
    });
  }
  open(owner: number, html: string) {
    if (!this.owners.has(owner) || typeof html !== 'string' || Buffer.byteLength(html) > 2_000_000) throw new Error('Invalid sandbox view.');
    const url = `ada-toolkit://view/${randomUUID()}`;
    this.documents.set(url, { html, owner }); return url;
  }
  close(owner: number, url: string) { if (this.documents.get(url)?.owner === owner) this.documents.delete(url); }
  attach(window: BrowserWindow) {
    const owner = window.webContents.id;
    if (this.owners.has(owner)) return;
    this.owners.add(owner);
    const clear = () => { for (const [url, document] of this.documents) if (document.owner === owner) this.documents.delete(url); };
    window.webContents.on('will-frame-navigate', event => { if (!event.isMainFrame && this.documents.get(event.url)?.owner !== owner) event.preventDefault(); });
    window.webContents.on('render-process-gone', clear);
    window.webContents.on('did-start-navigation', (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) clear(); });
    window.on('closed', () => { clear(); this.owners.delete(owner); });
  }
}
let shared: SandboxDocuments | undefined;
export function sandboxDocuments(owner: BrowserWindow) { shared ??= new SandboxDocuments(); shared.attach(owner); return shared; }
