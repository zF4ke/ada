import { screen, type BrowserWindow, type Rectangle } from 'electron';
import { windowBoundsMotion } from './window-bounds-motion.ts';
import { defaultDisplay, type DisplayPreferences } from '../../../packages/protocol/src/display.ts';
import { displayWindowSize } from './display-geometry.ts';

const geometry = { edgeInset: 16 } as const;

export function taskReaderWindow(view: BrowserWindow, frameInterval: () => number, suspend: (value: boolean) => void, display: () => DisplayPreferences = () => defaultDisplay) {
  let original: Rectangle | undefined, expanded = false;
  const animation = windowBoundsMotion(view, frameInterval);
  const expandedBounds = (bounds: Rectangle) => {
    const area = screen.getDisplayMatching(bounds).workArea;
    const { width, height } = displayWindowSize(display(), area, true);
    return { width, height,
      x: Math.max(area.x + geometry.edgeInset, Math.min(Math.round(bounds.x + (bounds.width - width) / 2), area.x + area.width - width - geometry.edgeInset)),
      y: Math.max(area.y + geometry.edgeInset, Math.min(Math.round(bounds.y + (bounds.height - height) / 2), area.y + area.height - height - geometry.edgeInset)) };
  };
  return { expanded: () => expanded, compactBounds: () => original ?? view.getBounds(), stop: animation.stop, finish: animation.finish,
    resize(bounds: Rectangle, reducedMotion: boolean, done: () => void) {
      if (expanded) original = bounds;
      animation.move(expanded ? expandedBounds(view.getBounds()) : bounds, reducedMotion, done);
    }, reading(value: boolean, reducedMotion = false) {
    if (typeof value !== 'boolean' || typeof reducedMotion !== 'boolean') throw new Error('Invalid reader size.');
    expanded = value;
    view.webContents.send('ada:window-expanded', value);
    if (value) {
      original ??= view.getBounds(); suspend(true);
      animation.move(expandedBounds(original), reducedMotion);
    } else if (original) {
      animation.move(original, reducedMotion, () => { if (!expanded) { original = undefined; suspend(false); } });
    }
  } };
}
