import { BrowserWindow, screen } from 'electron';
import { attachMaterial } from './material.ts';
import { taskReaderWindow } from './task-reader-window.ts';
import { windowSizing } from './window-sizing.ts';

/** Native backdrop and one retargetable height spring. The composer stays anchored. */
export function attachPresentation(view: BrowserWindow) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let position = view.getBounds().height;
  let target = position;
  let velocity = 0;
  let lastFrame = 0;
  let directResize = false;
  let manualSize = false;
  let contentRevision: string | undefined;
  let suspended = false, externallySuspended = false;
  const cancel = () => { clearTimeout(timer); timer = undefined; windowSizing(view, false); };
  const frameInterval = () => {
    // Match the display the window is on: a fixed 60 Hz cadence looks laggy on high-refresh monitors.
    const frequency = screen.getDisplayMatching(view.getBounds()).displayFrequency;
    return Number.isFinite(frequency) && frequency > 0 ? 1000 / frequency : 1000 / 60;
  };
  const reader = taskReaderWindow(view, frameInterval, value => {
    suspended = value || externallySuspended; cancel(); position = view.getBounds().height; velocity = 0;
  });
  const applyHeight = (height: number) => {
    const bounds = view.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const nextHeight = Math.round(Math.max(76, Math.min(height, area.height)));
    view.setBounds({ ...bounds, height: nextHeight, y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - nextHeight)) });
  };
  const step = () => {
    // A callback already queued by native resize reentrancy can outlive clearTimeout.
    if (view.isDestroyed() || directResize || manualSize || suspended) { cancel(); return; }
    const now = performance.now();
    const dt = Math.min((now - lastFrame) / 1000, .032);
    lastFrame = now;
    velocity += ((target - position) * 420 - velocity * 38) * dt;
    position += velocity * dt;
    if (Math.abs(target - position) < .5 && Math.abs(velocity) < 2) {
      position = target; velocity = 0; applyHeight(target); timer = undefined; windowSizing(view, false); return;
    }
    applyHeight(position);
    timer = setTimeout(step, Math.max(0, frameInterval() - (performance.now() - now)));
  };
  const fit = (height: number, reducedMotion: boolean, revision?: string) => {
    if (!Number.isFinite(height) || typeof reducedMotion !== 'boolean') throw new Error('Invalid window measurement.');
    if (revision !== undefined && (typeof revision !== 'string' || revision.length > 100)) throw new Error('Invalid content revision.');
    if (suspended) return;
    // A manual resize lasts until the conversation or the active panel changes.
    // It must not permanently disable growth for new messages.
    if (revision !== contentRevision) { manualSize = false; contentRevision = revision; }
    const frameHeight = view.getBounds().height - view.getContentBounds().height;
    const area = screen.getDisplayMatching(view.getBounds()).workArea;
    target = Math.max(76, Math.min(Math.ceil(height) + frameHeight, 620, area.height - 32));
    if (directResize || manualSize) return;
    if (reducedMotion || !view.isVisible()) {
      cancel(); position = target; velocity = 0; applyHeight(target); return;
    }
    if (!timer && Math.abs(view.getBounds().height - target) > .5) { windowSizing(view, true); position = view.getBounds().height; lastFrame = performance.now(); timer = setTimeout(step, 0); }
  };
  attachMaterial(view);
  view.on('will-move', () => { reader.stop(); cancel(); position = view.getBounds().height; velocity = 0; });
  view.on('will-resize', () => { directResize = true; manualSize = true; cancel(); reader.stop(); velocity = 0; });
  view.on('resized', () => { directResize = false; position = view.getBounds().height; });
  view.on('hide', () => { cancel(); reader.finish(); if (suspended) return; manualSize = false; position = target; velocity = 0; applyHeight(target); });
  view.on('closed', () => { cancel(); reader.stop(); });
  return { fit, expanded: reader.expanded, reading: reader.reading, suspend(value: boolean) { externallySuspended = value; suspended = value || reader.expanded(); cancel(); if (!suspended) { position = view.getBounds().height; velocity = 0; manualSize = false; contentRevision = undefined; } } };
}
