import { nativeImage, screen, type BrowserWindow } from 'electron';
import { badgeLabel, badgeScript } from './unread-badge.ts';

let latest = 0;
export async function showUnreadBadge(view: BrowserWindow, count: number) {
  const request = ++latest, description = count ? `${count} unread alerts` : 'No unread alerts';
  if (!count) return view.setOverlayIcon(null, description);
  const scaleFactor = screen.getDisplayMatching(view.getBounds()).scaleFactor, size = Math.round(16 * scaleFactor);
  try {
    const dataURL = await view.webContents.executeJavaScript(badgeScript(badgeLabel(count), size), true) as string;
    if (request !== latest || view.isDestroyed()) return;
    const image = nativeImage.createEmpty(); image.addRepresentation({ scaleFactor, dataURL });
    view.setOverlayIcon(image, description);
  } catch (error) { console.error('The unread badge could not be drawn.', error instanceof Error ? error.message : 'Unknown error'); }
}
