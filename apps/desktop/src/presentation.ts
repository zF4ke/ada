import { BrowserWindow, screen } from 'electron';
import { attachMaterial } from './material.ts';

const taskReaderGeometry = { width: 1040, height: 900, horizontalClearance: 100, verticalClearance: 48, navigationClearance: 72, edgeInset: 16 } as const;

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
  let suspended = false;
  let readingBounds: Electron.Rectangle | undefined;
  const cancel = () => { clearTimeout(timer); timer = undefined; };
  const frameInterval = () => {
    // Match the display the window is on: a fixed 60 Hz cadence looks laggy on high-refresh monitors.
    const frequency = screen.getDisplayMatching(view.getBounds()).displayFrequency;
    return Number.isFinite(frequency) && frequency > 0 ? 1000 / frequency : 1000 / 60;
  };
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
      position = target; velocity = 0; applyHeight(target); timer = undefined; return;
    }
    applyHeight(position);
    timer = setTimeout(step, frameInterval());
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
    if (!timer) { position = view.getBounds().height; lastFrame = performance.now(); timer = setTimeout(step, 0); }
  };
  attachMaterial(view);
  view.on('will-resize', () => { directResize = true; manualSize = true; cancel(); velocity = 0; });
  view.on('resized', () => { directResize = false; position = view.getBounds().height; });
  view.on('hide', () => { cancel(); if (suspended) return; manualSize = false; position = target; velocity = 0; applyHeight(target); });
  view.on('closed', () => { cancel(); });
  return { fit, reading(expanded: boolean) {
    if (typeof expanded !== 'boolean') throw new Error('Invalid reader size.');
    if (expanded && !readingBounds) {
      readingBounds = view.getBounds(); suspended = true; cancel();
      const area = screen.getDisplayMatching(readingBounds).workArea;
      const width = Math.min(taskReaderGeometry.width, area.width - taskReaderGeometry.horizontalClearance), height = Math.min(taskReaderGeometry.height, area.height - taskReaderGeometry.verticalClearance);
      view.setBounds({ width, height, x: Math.max(area.x + taskReaderGeometry.navigationClearance, Math.min(readingBounds.x, area.x + area.width - width - taskReaderGeometry.edgeInset)), y: area.y + Math.round((area.height - height) / 2) });
    } else if (!expanded && readingBounds) {
      view.setBounds(readingBounds); readingBounds = undefined; suspended = false; position = view.getBounds().height; velocity = 0;
    }
  }, suspend(value: boolean) { suspended = value; cancel(); if (!value) { position = view.getBounds().height; velocity = 0; manualSize = false; contentRevision = undefined; } } };
}
