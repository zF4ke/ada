import { screen, type BrowserWindow, type Rectangle } from 'electron';
import { windowBoundsMotion } from './window-bounds-motion.ts';

const geometry = { width: 1040, height: 900, edgeInset: 16 } as const;

export function taskReaderWindow(view: BrowserWindow, frameInterval: () => number, suspend: (value: boolean) => void) {
  let original: Rectangle | undefined, expanded = false;
  const animation = windowBoundsMotion(view, frameInterval);
  return { expanded: () => expanded, stop: animation.stop, finish: animation.finish, reading(value: boolean, reducedMotion = false) {
    if (typeof value !== 'boolean' || typeof reducedMotion !== 'boolean') throw new Error('Invalid reader size.');
    expanded = value;
    view.webContents.send('ada:window-expanded', value);
    if (value) {
      original ??= view.getBounds(); suspend(true);
      const area = screen.getDisplayMatching(original).workArea;
      const width = Math.min(geometry.width, area.width - geometry.edgeInset * 2), height = Math.min(geometry.height, area.height - geometry.edgeInset * 2);
      const x = Math.round(original.x + (original.width - width) / 2), y = Math.round(original.y + (original.height - height) / 2);
      animation.move({ width, height,
        x: Math.max(area.x + geometry.edgeInset, Math.min(x, area.x + area.width - width - geometry.edgeInset)),
        y: Math.max(area.y + geometry.edgeInset, Math.min(y, area.y + area.height - height - geometry.edgeInset)) }, reducedMotion);
    } else if (original) {
      animation.move(original, reducedMotion, () => { if (!expanded) { original = undefined; suspend(false); } });
    }
  } };
}
