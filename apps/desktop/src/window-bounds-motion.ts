import type { BrowserWindow, Rectangle } from 'electron';
import { windowSizing } from './window-sizing.ts';

const motion = { stiffness: 420, damping: 38, maximumStepSeconds: .032, positionTolerance: .5, velocityTolerance: 2 } as const;
const axes = ['x', 'y', 'width', 'height'] as const;

/** Retarget all native edges together, preserving velocity through a reversal. */
export function windowBoundsMotion(view: BrowserWindow, frameInterval: () => number) {
  let position = view.getBounds(), target = position;
  let velocity = { x: 0, y: 0, width: 0, height: 0 };
  let timer: ReturnType<typeof setTimeout> | undefined, lastFrame = 0;
  let active = false;
  let completed: (() => void) | undefined;
  const stop = () => { clearTimeout(timer); timer = undefined; completed = undefined; active = false; windowSizing(view, false); };
  const apply = () => view.setBounds({ x: Math.round(position.x), y: Math.round(position.y), width: Math.round(position.width), height: Math.round(position.height) });
  const finish = () => {
    if (!active) return;
    const callback = completed; stop(); position = { ...target }; velocity = { x: 0, y: 0, width: 0, height: 0 };
    if (!view.isDestroyed()) apply(); callback?.();
  };
  const step = () => {
    if (view.isDestroyed()) { stop(); return; }
    const now = performance.now(), dt = Math.min((now - lastFrame) / 1000, motion.maximumStepSeconds); lastFrame = now;
    for (const axis of axes) {
      velocity[axis] += ((target[axis] - position[axis]) * motion.stiffness - velocity[axis] * motion.damping) * dt;
      position[axis] += velocity[axis] * dt;
    }
    if (axes.every(axis => Math.abs(target[axis] - position[axis]) < motion.positionTolerance && Math.abs(velocity[axis]) < motion.velocityTolerance)) { finish(); return; }
    apply(); timer = setTimeout(step, Math.max(0, frameInterval() - (performance.now() - now)));
  };
  return { stop, finish, move(bounds: Rectangle, reducedMotion: boolean, done?: () => void) {
    target = { ...bounds }; completed = done; active = true;
    if (reducedMotion || !view.isVisible()) { finish(); return; }
    if (!timer) { windowSizing(view, true); position = view.getBounds(); velocity = { x: 0, y: 0, width: 0, height: 0 }; lastFrame = performance.now(); timer = setTimeout(step, 0); }
  } };
}
