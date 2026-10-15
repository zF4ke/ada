import { BrowserWindow, screen, systemPreferences } from 'electron';
import type { ScreenShare } from '../../../packages/protocol/src/screen-sharing.ts';
import type { attachPresentation } from './presentation.ts';
import type { createNavigationWindow } from './navigation-window.ts';
import { windowBoundsMotion } from './window-bounds-motion.ts';

/** Keep the renderer and its capture track alive through native shape changes. */
export function attachShareCompanion(view: BrowserWindow, presentation: ReturnType<typeof attachPresentation>, navigation: Awaited<ReturnType<typeof createNavigationWindow>>, keepOpen: () => boolean) {
  let original: Electron.Rectangle | undefined, restoring = false;
  const animation = windowBoundsMotion(view, () => {
    const frequency = screen.getDisplayMatching(view.getBounds()).displayFrequency;
    return Number.isFinite(frequency) && frequency > 0 ? 1000 / frequency : 1000 / 60;
  });
  const animate = (bounds: Electron.Rectangle, done?: () => void) => animation.move(bounds, systemPreferences.getAnimationSettings().prefersReducedMotion, done);
  const finishRestore = () => {
    original = undefined; restoring = false;
    if (view.isDestroyed()) return;
    view.setMinimumSize(460, 76); presentation.suspend(false); navigation.setCompact(false); view.setAlwaysOnTop(keepOpen());
  };
  const setShare = (share: ScreenShare | null) => {
    if (share) {
      if (original && !restoring) return;
      original ??= view.getBounds(); restoring = false;
      presentation.suspend(true); navigation.setCompact(true);
      view.setMinimumSize(300, 76); view.setAlwaysOnTop(true);
      const area = screen.getDisplayMatching(original).workArea;
      const width = Math.min(320, area.width - 32), height = Math.min(400, area.height - 32);
      animate({ x: area.x + area.width - width - 16, y: area.y + area.height - height - 16, width, height });
      view.showInactive();
    } else if (original && !restoring) {
      restoring = true; animate(original, finishRestore);
    }
  };
  const interrupt = () => { animation.stop(); if (restoring) finishRestore(); };
  view.on('will-move', interrupt); view.on('will-resize', interrupt);
  view.on('always-on-top-changed', (_event, onTop) => {
    if (original && !onTop && !view.isDestroyed()) view.setAlwaysOnTop(true);
  });
  return { setShare, active: () => Boolean(original), dispose: animation.stop };
}
