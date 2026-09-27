import { BrowserWindow, ipcMain, screen } from 'electron';
import { join } from 'node:path';
import { attachMaterial } from './material.ts';
import { destinations, type Destination, type NavigationState } from '../../../packages/protocol/src/navigation.ts';

const width = 56, height = 16 + destinations.length * 44 + (destinations.length - 1) * 6, gap = 12;
const mainUrl = 'ada://app/index.html', railUrl = 'ada://app/index.html?navigation';

/** A real child window leaves the desktop gap uncovered and clickable. */
export async function createNavigationWindow(owner: BrowserWindow, hide: () => Promise<void>, canClose: () => boolean) {
  const rail = new BrowserWindow({
    parent: owner, width, height, show: false, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, skipTaskbar: true, title: 'Ada navigation', backgroundColor: '#08090a',
    webPreferences: { preload: join(__dirname, 'navigation-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  attachMaterial(rail);
  rail.on('page-title-updated', event => event.preventDefault());
  rail.on('close', event => { if (!canClose() && !owner.isDestroyed()) { event.preventDefault(); void hide(); } });
  rail.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  rail.webContents.on('will-navigate', event => event.preventDefault());
  let state: NavigationState = { destination: 'conversation', revision: 0, openTasks: 0 };
  let syncing = false, loaded = false;
  const sync = () => {
    if (syncing || owner.isDestroyed() || rail.isDestroyed()) return;
    syncing = true;
    try {
      const bounds = owner.getBounds(), area = screen.getDisplayMatching(bounds).workArea;
      // Reserve room on the left. The launcher remains within the same display.
      const minimumX = area.x + width + gap;
      const ownerWidth = Math.min(bounds.width, Math.max(owner.getMinimumSize()[0]!, area.width - width - gap));
      const x = Math.max(minimumX, Math.min(bounds.x, area.x + area.width - ownerWidth));
      if (x !== bounds.x || ownerWidth !== bounds.width) owner.setBounds({ ...bounds, x, width: ownerWidth });
      const next = { x: x - width - gap, y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)), width, height };
      const current = rail.getBounds();
      if (Object.keys(next).some(key => next[key as keyof typeof next] !== current[key as keyof typeof next])) rail.setBounds(next);
    } finally { syncing = false; }
  };
  const reveal = () => { sync(); if (loaded && owner.isVisible() && !owner.isMinimized()) rail.showInactive(); };
  const conceal = () => { if (!rail.isDestroyed()) rail.hide(); };
  const guard = (event: Electron.IpcMainInvokeEvent, railOnly = false) => {
    const sender = event.sender;
    const allowed = sender === rail.webContents ? railUrl : !railOnly && sender === owner.webContents ? mainUrl : undefined;
    if (!allowed || event.senderFrame !== sender.mainFrame || event.senderFrame.url !== allowed) throw new Error('Invalid navigation sender.');
  };
  ipcMain.handle('ada:navigation-state', event => { guard(event); return state; });
  const navigate = (destination: Destination) => {
    if (!destinations.includes(destination)) throw new Error('Unknown view.');
    state = { ...state, destination, revision: state.revision + 1 };
    for (const view of [owner, rail]) if (!view.isDestroyed()) view.webContents.send('ada:navigation-change', state);
  };
  const setOpenTasks = (openTasks: number) => {
    if (state.openTasks === openTasks) return;
    state = { ...state, openTasks };
    if (!rail.isDestroyed()) rail.webContents.send('ada:navigation-change', state);
  };
  ipcMain.handle('ada:navigate', (event, destination: Destination) => { guard(event); navigate(destination); });
  ipcMain.handle('ada:navigation-focus-main', event => { guard(event, true); owner.focus(); });
  owner.on('move', sync); owner.on('resize', sync);
  owner.on('show', reveal); owner.on('restore', reveal);
  owner.on('hide', conceal); owner.on('minimize', conceal);
  screen.on('display-metrics-changed', sync);
  screen.on('display-removed', sync);
  rail.webContents.on('render-process-gone', () => { if (!owner.isDestroyed()) void rail.loadURL(railUrl); });
  rail.on('closed', () => {
    owner.off('move', sync); owner.off('resize', sync); owner.off('show', reveal); owner.off('restore', reveal); owner.off('hide', conceal); owner.off('minimize', conceal);
    screen.off('display-metrics-changed', sync); screen.off('display-removed', sync);
    for (const channel of ['ada:navigation-state', 'ada:navigate', 'ada:navigation-focus-main']) ipcMain.removeHandler(channel);
  });
  await rail.loadURL(railUrl);
  loaded = true;
  sync();
  return { rail, navigate, setOpenTasks, focused: () => !rail.isDestroyed() && rail.isFocused() };
}
