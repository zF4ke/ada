import { BrowserWindow, ipcMain, screen } from 'electron';
import { join } from 'node:path';
import { attachMaterial } from './material.ts';
import { destinations, shortcutActions, type ShortcutAction, type Destination, type NavigationState, type NavigationShortcuts } from '../../../packages/protocol/src/navigation.ts';

const baseWidth = 56, baseHeight = 16 + destinations.length * 44 + (destinations.length - 1) * 6, gap = 12;
const mainUrl = 'ada://app/index.html', railUrl = 'ada://app/index.html?navigation';

/** A real child window leaves the desktop gap uncovered and clickable. */
export async function createNavigationWindow(owner: BrowserWindow, hide: () => Promise<void>, canClose: () => boolean, scale = 1) {
  let width = Math.round(baseWidth * scale), height = Math.round(baseHeight * scale);
  const rail = new BrowserWindow({
    parent: owner, width, height, show: false, frame: false, resizable: false, movable: false,
    minimizable: false, maximizable: false, skipTaskbar: true, title: 'Ada navigation', backgroundColor: '#08090a',
    webPreferences: { preload: join(__dirname, 'navigation-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  attachMaterial(rail);
  rail.webContents.setZoomMode('isolated');
  rail.webContents.setZoomFactor(scale);
  rail.webContents.on('did-finish-load', () => rail.webContents.setZoomFactor(scale));
  rail.on('page-title-updated', event => event.preventDefault());
  rail.on('close', event => { if (!canClose() && !owner.isDestroyed()) { event.preventDefault(); void hide(); } });
  rail.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  rail.webContents.on('will-navigate', event => event.preventDefault());
  let state: NavigationState = { destination: 'conversation', revision: 0, openTasks: 0 };
  let syncing = false, loaded = false;
  let compact = false;
  const sync = (constrain: boolean) => {
    if (compact || syncing || owner.isDestroyed() || rail.isDestroyed()) return;
    syncing = true;
    try {
      const bounds = owner.getBounds(), area = screen.getDisplayMatching(bounds).workArea;
      // While dragging, follow the owner across displays without snapping it back to the old work area.
      const ownerWidth = constrain ? Math.min(bounds.width, Math.max(owner.getMinimumSize()[0]!, area.width - width - gap)) : bounds.width;
      const x = constrain ? Math.max(area.x + width + gap, Math.min(bounds.x, area.x + area.width - ownerWidth)) : bounds.x;
      if (x !== bounds.x || ownerWidth !== bounds.width) owner.setBounds({ ...bounds, x, width: ownerWidth });
      const railHeight = Math.min(height, area.height);
      const next = { x: x - width - gap, y: constrain ? Math.max(area.y, Math.min(bounds.y, area.y + area.height - railHeight)) : bounds.y, width, height: railHeight };
      const current = rail.getBounds();
      if (Object.keys(next).some(key => next[key as keyof typeof next] !== current[key as keyof typeof next])) rail.setBounds(next);
    } finally { syncing = false; }
  };
  const follow = () => sync(false), fit = () => sync(true);
  const reveal = () => {
    if (compact || owner.isDestroyed() || rail.isDestroyed()) return;
    fit();
    if (loaded && owner.isVisible() && !owner.isMinimized()) {
      rail.showInactive();
      if (owner.isFocused()) rail.moveTop();
    }
  };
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
  const setUpdates = (updates: number) => {
    if (state.updates === updates) return;
    state = { ...state, updates };
    if (!rail.isDestroyed()) rail.webContents.send('ada:navigation-change', state);
  };
  ipcMain.handle('ada:shortcut', (event, action: ShortcutAction) => { guard(event); if (!shortcutActions.includes(action)) throw new Error('Unknown shortcut action.'); if (destinations.includes(action as Destination)) navigate(action as Destination); else { if (!owner.isFocused()) owner.focus(); owner.webContents.send('ada:shortcut-action', action); } });
  ipcMain.handle('ada:navigate', (event, destination: Destination) => { guard(event); navigate(destination); });
  ipcMain.handle('ada:navigation-focus-main', event => { guard(event, true); owner.focus(); });
  owner.on('move', follow); owner.on('moved', fit); owner.on('resize', follow);
  owner.on('show', reveal); owner.on('restore', reveal); owner.on('focus', reveal);
  owner.on('hide', conceal); owner.on('minimize', conceal);
  screen.on('display-metrics-changed', fit);
  screen.on('display-removed', fit);
  rail.webContents.on('render-process-gone', () => { if (!owner.isDestroyed()) void rail.loadURL(railUrl); });
  rail.on('closed', () => {
    owner.off('move', follow); owner.off('moved', fit); owner.off('resize', follow); owner.off('show', reveal); owner.off('restore', reveal); owner.off('focus', reveal); owner.off('hide', conceal); owner.off('minimize', conceal);
    screen.off('display-metrics-changed', fit); screen.off('display-removed', fit);
    for (const channel of ['ada:navigation-state', 'ada:navigate', 'ada:navigation-focus-main']) ipcMain.removeHandler(channel);
  });
  await rail.loadURL(railUrl);
  loaded = true;
  reveal();
  return { rail, navigate, setOpenTasks, setUpdates, scale: () => scale, setScale(value: number) {
    scale = value; width = Math.round(baseWidth * scale); height = Math.round(baseHeight * scale);
    rail.webContents.setZoomFactor(scale); fit();
  }, setShortcuts(shortcuts: NavigationShortcuts) { state = { ...state, shortcuts }; if (!rail.isDestroyed()) rail.webContents.send('ada:navigation-change', state); }, setCompact(value: boolean) { compact = value; if (value) conceal(); else reveal(); }, focused: () => !rail.isDestroyed() && rail.isFocused() };
}
