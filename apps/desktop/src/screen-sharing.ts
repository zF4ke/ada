import { desktopCapturer, ipcMain, type BrowserWindow, type Session, type DesktopCapturerSource } from 'electron';
import { randomUUID } from 'node:crypto';
import type { ConversationClient } from './conversation.ts';
import type { FrameRequest, ScreenShare, SharedFrame } from '../../../packages/protocol/src/screen-sharing.ts';

export function attachScreenSharing(view: BrowserWindow, session: Session, client: ConversationClient, guard: (event: Electron.IpcMainInvokeEvent) => void, changed: (share: ScreenShare | null) => void) {
  let sources: DesktopCapturerSource[] = [], listedAt = 0;
  let selected: { source: DesktopCapturerSource; share: ScreenShare; expires: number } | undefined;
  let activeSourceId: string | undefined;
  let active: ScreenShare | null = null, lifetime: AbortController | undefined;
  let pending: FrameRequest | null = null;
  let received: (() => void) | undefined;
  const allowed = (contents: Electron.WebContents | null) => contents === view.webContents && Boolean(selected && selected.expires > Date.now());
  session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    allowed(contents) && details.isMainFrame && details.requestingUrl === 'ada://app/index.html' &&
    (permission === 'display-capture' || permission === 'media' && (!details.mediaType || details.mediaType === 'unknown')));
  session.setPermissionRequestHandler((contents, permission, callback, details) => callback(
    allowed(contents) && details.isMainFrame && details.requestingUrl === 'ada://app/index.html' &&
    (permission === 'display-capture' || permission === 'media' && 'mediaTypes' in details && details.mediaTypes?.length === 0)));
  session.setDisplayMediaRequestHandler((request, callback) => {
    const grant = selected;
    if (!grant || grant.expires < Date.now() || request.frame !== view.webContents.mainFrame || request.frame.url !== 'ada://app/index.html' || request.audioRequested || !request.videoRequested) { callback({}); return; }
    selected = undefined;
    callback({ video: grant.source });
  });
  async function stop(id?: string) {
    if (id && active?.id !== id) return;
    const prior = active; active = null; activeSourceId = undefined; selected = undefined; pending = null;
    lifetime?.abort(); lifetime = undefined; received?.(); received = undefined;
    if (!view.isDestroyed()) { view.webContents.setBackgroundThrottling(true); view.webContents.send('ada:screen-ended', prior?.id); }
    changed(null);
    if (prior) await client.screenRequest('/stop', { id: prior.id }).catch(() => undefined);
  }
  async function poll(share: ScreenShare, signal: AbortSignal) {
    try {
      while (!signal.aborted && active?.id === share.id) {
        const request = await client.screenRequest<FrameRequest | null>(`/next?id=${encodeURIComponent(share.id)}`, undefined, signal);
        if (!request || signal.aborted) continue;
        pending = request;
        await new Promise<void>(resolve => {
          const timer = setTimeout(done, 9000);
          function done() { clearTimeout(timer); signal.removeEventListener('abort', done); received = undefined; resolve(); }
          received = done; signal.addEventListener('abort', done, { once: true });
          view.webContents.send('ada:screen-frame-request', request);
        });
        pending = null;
      }
    } catch { if (!signal.aborted) await stop(share.id); }
  }
  ipcMain.handle('ada:screen-sources', async event => {
    guard(event);
    sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 240, height: 150 } }); listedAt = Date.now();
    return sources.filter(source => source.id !== view.getMediaSourceId()).map(source => ({ id: source.id, name: source.name, kind: source.id.startsWith('screen:') ? 'screen' : 'window', thumbnail: source.thumbnail.toDataURL() }));
  });
  ipcMain.handle('ada:screen-select', async (event, id: string) => {
    guard(event);
    const source = sources.find(source => source.id === id);
    if (!source || Date.now() - listedAt > 60000) throw new Error('Refresh the available screens and windows.');
    await stop();
    const share: ScreenShare = { id: randomUUID(), name: source.name, kind: source.id.startsWith('screen:') ? 'screen' : 'window', startedAt: new Date().toISOString() };
    active = share; activeSourceId = source.id; selected = { source, share, expires: Date.now() + 10000 };
    const timer = setTimeout(() => { if (active?.id === share.id && !lifetime) void stop(share.id); }, 10000); timer.unref();
    return share;
  });
  ipcMain.handle('ada:screen-ready', async (event, id: string) => {
    guard(event);
    if (active?.id !== id || selected || lifetime) throw new Error('That screen selection expired.');
    const share = active, controller = new AbortController(); lifetime = controller;
    try {
      await client.screenRequest('/start', share, controller.signal);
      if (active?.id !== id || controller.signal.aborted) throw new Error('Screen sharing stopped.');
      view.webContents.setBackgroundThrottling(false); changed(share); void poll(share, controller.signal);
    } catch (error) { await stop(id); throw error; }
  });
  ipcMain.handle('ada:screen-stop', (event, id: string) => { guard(event); return stop(id); });
  ipcMain.handle('ada:screen-capture', async (event, request: FrameRequest) => {
    guard(event);
    if (!request || active?.id !== request.shareId || pending?.id !== request.id || !activeSourceId) throw new Error('Screen observation expired.');
    const sourceId = activeSourceId, shareId = active.id;
    const current = await desktopCapturer.getSources({ types: [active.kind], thumbnailSize: { width: 2560, height: 1440 } });
    const image = current.find(source => source.id === sourceId)?.thumbnail;
    if (active?.id !== shareId || pending?.id !== request.id || !image || image.isEmpty()) throw new Error('The selected screen is unavailable.');
    const presentedAt = new Date().toISOString(), size = image.getSize();
    return { presentedAt, encodedAt: new Date().toISOString(), width: size.width, height: size.height, jpeg: image.toJPEG(88).toString('base64') };
  });
  ipcMain.handle('ada:screen-frame', async (event, frame: SharedFrame | { shareId: string; requestId: string; unavailable: true }) => {
    guard(event);
    if (!frame || active?.id !== frame.shareId || pending?.id !== frame.requestId) throw new Error('Screen observation expired.');
    try {
      if ('unavailable' in frame) await client.screenRequest('/fail', { id: frame.shareId, requestId: frame.requestId });
      else await client.screenRequest('/frame', frame);
    } finally { received?.(); }
  });
  view.webContents.on('render-process-gone', () => { void stop(); });
  view.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) void stop(); });
  client.on('state', state => { if (active && state.connection !== 'connected') void stop(); });
  return { stop };
}
