import { BrowserWindow, nativeTheme, screen } from 'electron';
import { release } from 'node:os';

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
  const cancel = () => { clearTimeout(timer); timer = undefined; };
  const applyHeight = (height: number) => {
    const bounds = view.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const nextHeight = Math.round(Math.max(76, Math.min(height, area.height)));
    view.setBounds({ ...bounds, height: nextHeight, y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - nextHeight)) });
  };
  const step = () => {
    // A callback already queued by native resize reentrancy can outlive clearTimeout.
    if (view.isDestroyed() || directResize || manualSize) { cancel(); return; }
    const now = performance.now();
    const dt = Math.min((now - lastFrame) / 1000, .032);
    lastFrame = now;
    velocity += ((target - position) * 420 - velocity * 38) * dt;
    position += velocity * dt;
    if (Math.abs(target - position) < .5 && Math.abs(velocity) < 2) {
      position = target; velocity = 0; applyHeight(target); timer = undefined; return;
    }
    applyHeight(position);
    timer = setTimeout(step, 1000 / 60);
  };
  const fit = (height: number, reducedMotion: boolean, revision?: string) => {
    if (!Number.isFinite(height) || typeof reducedMotion !== 'boolean') throw new Error('Invalid window measurement.');
    if (revision !== undefined && (typeof revision !== 'string' || revision.length > 100)) throw new Error('Invalid content revision.');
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
  const updateMaterial = () => {
    const supported = process.platform === 'win32' && Number(release().split('.')[2]) >= 22621;
    const glass = supported && !nativeTheme.prefersReducedTransparency && !nativeTheme.shouldUseHighContrastColors;
    view.setBackgroundMaterial(glass ? 'acrylic' : 'none');
    view.setBackgroundColor(glass ? '#00000000' : '#202329');
  };
  nativeTheme.themeSource = 'dark';
  updateMaterial();
  nativeTheme.on('updated', updateMaterial);
  view.on('will-resize', () => { directResize = true; manualSize = true; cancel(); velocity = 0; });
  view.on('resized', () => { directResize = false; position = view.getBounds().height; });
  view.on('hide', () => { cancel(); manualSize = false; position = target; velocity = 0; applyHeight(target); });
  view.on('closed', () => { cancel(); nativeTheme.off('updated', updateMaterial); });
  return { fit };
}
