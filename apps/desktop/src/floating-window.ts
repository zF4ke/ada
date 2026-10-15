import { BrowserWindow, screen } from 'electron';
import { join } from 'node:path';
import { attachMaterial } from './material.ts';

export function floatingWindow(owner: BrowserWindow, title: string, preload: string, size?: { width: number; height: number; minWidth: number; minHeight: number }) {
  const bounds = owner.getBounds(), area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(size?.width ?? 560, area.width), height = Math.min(size?.height ?? 580, area.height);
  const view = new BrowserWindow({ width, height, minWidth: size?.minWidth ?? 360, minHeight: size?.minHeight ?? 240, show: false, frame: false,
    x: Math.max(area.x, Math.min(bounds.x + bounds.width + 16, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
    title, backgroundColor: '#08090a', icon: join(__dirname, 'assets', 'ada.ico'),
    webPreferences: { preload: join(__dirname, preload), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  attachMaterial(view);
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', event => event.preventDefault());
  view.webContents.on('page-title-updated', event => event.preventDefault());
  return view;
}
