import { BrowserWindow, screen } from 'electron';
import type { ScreenShare } from '../../../packages/protocol/src/screen-sharing.ts';
import type { attachPresentation } from './presentation.ts';
import type { createNavigationWindow } from './navigation-window.ts';

/** Keep the same renderer alive so its capture track survives the shape change. */
export function attachShareCompanion(view: BrowserWindow, presentation: ReturnType<typeof attachPresentation>, navigation: Awaited<ReturnType<typeof createNavigationWindow>>, keepOpen: () => boolean) {
  let original: Electron.Rectangle | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  const animate = (target: Electron.Rectangle, done?: () => void) => {
    clearTimeout(timer);
    const current = ++generation;
    const start = view.getBounds();
    const began = performance.now();
    const step = () => {
      if (view.isDestroyed() || current !== generation) return;
      const progress = Math.min(1, (performance.now() - began) / 240);
      const ease = 1 - Math.pow(1 - progress, 3);
      const next = Object.fromEntries((['x', 'y', 'width', 'height'] as const).map(key => [key, Math.round(start[key] + (target[key] - start[key]) * ease)])) as unknown as Electron.Rectangle;
      view.setBounds(next);
      if (progress < 1) timer = setTimeout(step, 16);
      else { timer = undefined; done?.(); }
    };
    step();
  };
  const setShare = (share: ScreenShare | null) => {
    if (share) {
      if (original) return;
      original = view.getBounds();
      presentation.suspend(true);
      navigation.setCompact(true);
      view.setMinimumSize(300, 76);
      view.setAlwaysOnTop(true);
      const area = screen.getDisplayMatching(original).workArea;
      const width = Math.min(320, area.width - 32), height = Math.min(400, area.height - 32);
      animate({ x: area.x + area.width - width - 16, y: area.y + area.height - height - 16, width, height });
      view.showInactive();
    } else if (original) {
      const bounds = original; original = undefined;
      animate(bounds, () => { view.setMinimumSize(460, 76); presentation.suspend(false); navigation.setCompact(false); view.setAlwaysOnTop(keepOpen()); });
    }
  };
  view.on('always-on-top-changed', (_event, onTop) => {
    if (original && !onTop && !view.isDestroyed()) view.setAlwaysOnTop(true);
  });
  return { setShare, active: () => Boolean(original), dispose: () => { clearTimeout(timer); generation++; } };
}
