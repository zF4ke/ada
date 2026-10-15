import type { BrowserWindow } from 'electron';

export function windowSizing(view: BrowserWindow, active: boolean) {
  if (!view.isDestroyed() && !view.webContents.isDestroyed()) view.webContents.send('ada:window-sizing', active);
}
