import { BrowserWindow, ipcMain, screen, systemPreferences } from 'electron';
import { join } from 'node:path';
import type { ScheduleOccurrence } from '../../../packages/protocol/src/schedules.ts';
import type { ReminderCard } from '../../../packages/protocol/src/reminder-popup.ts';
import type { NativeNoticeResult } from './native-notices.ts';

const popupUrl = 'ada://app/index.html?reminders';
const width = 360, inset = 16, maxCards = 4, fadeMs = 140;

/**
 * Ada's own corner popup for reminders. It appears without taking focus, over other work
 * while Ada is hidden. It stays focusable: Windows lets Ada come forward only after a click
 * that activates one of its windows. Windows banners are not used.
 */
export function createReminderPopups(scale: () => number, open: (card: ReminderCard) => void) {
  let popup: BrowserWindow | undefined, loading: Promise<BrowserWindow> | undefined;
  let cards: ReminderCard[] = [], contentHeight = 0, fade: ReturnType<typeof setInterval> | undefined;
  const guard = (event: Electron.IpcMainInvokeEvent) => {
    if (!popup || event.sender !== popup.webContents || event.senderFrame !== event.sender.mainFrame || event.senderFrame.url !== popupUrl) throw new Error('Invalid reminder popup sender.');
  };
  const place = () => {
    if (!popup || popup.isDestroyed() || !contentHeight) return;
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const w = Math.round(width * scale()), h = Math.min(Math.round(contentHeight * scale()), area.height - inset * 2);
    popup.setBounds({ x: area.x + area.width - w - inset, y: area.y + area.height - h - inset, width: w, height: h });
  };
  const publish = () => { if (popup && !popup.isDestroyed()) popup.webContents.send('ada:reminder-popup-change', cards); };
  const reveal = () => {
    if (!popup || popup.isDestroyed() || popup.isVisible() || !cards.length || !contentHeight) return;
    place();
    clearInterval(fade);
    if (!systemPreferences.getAnimationSettings().shouldRenderRichAnimation) { popup.setOpacity(1); popup.showInactive(); return; }
    const started = Date.now();
    popup.setOpacity(0); popup.showInactive();
    fade = setInterval(() => {
      const progress = Math.min(1, (Date.now() - started) / fadeMs);
      if (!popup || popup.isDestroyed()) return clearInterval(fade);
      popup.setOpacity(1 - (1 - progress) ** 3);
      if (progress === 1) clearInterval(fade);
    }, 16);
  };
  const remove = (id: string) => {
    cards = cards.filter(card => card.id !== id);
    publish();
    if (!cards.length && popup && !popup.isDestroyed()) { clearInterval(fade); popup.hide(); contentHeight = 0; }
  };
  const create = () => loading ??= (async () => {
    const view = new BrowserWindow({
      width, height: 120, show: false, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
      fullscreenable: false, skipTaskbar: true, alwaysOnTop: true, title: 'Ada reminder', backgroundColor: '#0a0a0a',
      // A hidden popup must keep rendering so the next reminder can measure itself before it appears.
      webPreferences: { preload: join(__dirname, 'reminder-popup-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
    });
    view.setAlwaysOnTop(true, 'pop-up-menu');
    view.webContents.setZoomMode('isolated');
    view.webContents.on('did-finish-load', () => view.webContents.setZoomFactor(scale()));
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.webContents.on('will-navigate', event => event.preventDefault());
    view.on('page-title-updated', event => event.preventDefault());
    view.webContents.on('render-process-gone', () => { if (!view.isDestroyed()) { contentHeight = 0; void view.loadURL(popupUrl); } });
    view.on('closed', () => { clearInterval(fade); popup = undefined; loading = undefined; contentHeight = 0; });
    popup = view;
    try { await view.loadURL(popupUrl); }
    catch (error) { loading = undefined; popup = undefined; if (!view.isDestroyed()) view.destroy(); throw error; }
    return view;
  })();
  ipcMain.handle('ada:reminder-popup-cards', event => { guard(event); return cards; });
  ipcMain.handle('ada:reminder-popup-dismiss', (event, id: unknown) => { guard(event); if (typeof id === 'string') remove(id); });
  ipcMain.handle('ada:reminder-popup-open', (event, id: unknown) => {
    guard(event); const card = cards.find(item => item.id === id);
    // Bring Ada forward while this click still holds the foreground, then hide the card.
    if (card) { open(card); remove(card.id); }
  });
  ipcMain.handle('ada:reminder-popup-resize', (event, height: unknown) => {
    guard(event);
    if (typeof height !== 'number' || !Number.isFinite(height) || height < 0 || height > 4000) throw new Error('Invalid popup height.');
    contentHeight = Math.ceil(height);
    if (popup?.isVisible()) place(); else reveal();
  });
  return {
    async show(reminder: ScheduleOccurrence): Promise<NativeNoticeResult> {
      try {
        await create();
        cards = [...cards.filter(card => card.id !== reminder.id), { id: reminder.id, text: reminder.text, dueAt: reminder.dueAt }].slice(-maxCards);
        publish(); reveal();
        return { status: 'sent' };
      } catch { return { status: 'failed', error: 'The reminder popup could not open.' }; }
    },
    close() {
      for (const channel of ['ada:reminder-popup-cards', 'ada:reminder-popup-dismiss', 'ada:reminder-popup-open', 'ada:reminder-popup-resize']) ipcMain.removeHandler(channel);
      if (popup && !popup.isDestroyed()) popup.destroy();
    },
  };
}
