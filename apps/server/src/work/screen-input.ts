/** Navigation stays scoped to the freshly observed foreground window. */
import { screenModifiers, screenNavigationKeys } from './screen-keys.ts';
export { screenModifiers, screenNavigationKeys } from './screen-keys.ts';
export const screenInputPolicy = { maximumWheelSteps: 20, maximumTextLength: 1000 } as const;

export function validateScreenInput(args: Record<string, unknown>) {
  if (['click', 'scroll', 'move', 'drag'].includes(String(args.action))) {
    if (!Number.isInteger(args.x) || Number(args.x) < 0 || !Number.isInteger(args.y) || Number(args.y) < 0) throw new Error('Supply nonnegative image coordinates for the input target.');
  }
  if (args.modifiers !== undefined && (!Array.isArray(args.modifiers) || args.modifiers.some(value => !screenModifiers.some(modifier => modifier === value)) || new Set(args.modifiers).size !== args.modifiers.length)) throw new Error('Use distinct Control, Shift, Alt or Windows modifiers.');
  if (args.button !== undefined && !['left', 'right', 'middle'].includes(String(args.button))) throw new Error('Choose the left, right or middle mouse button.');
  if (args.clickCount !== undefined && args.clickCount !== 1 && args.clickCount !== 2) throw new Error('Click once or twice.');
  if (args.action === 'drag' && (!Number.isInteger(args.toX) || Number(args.toX) < 0 || !Number.isInteger(args.toY) || Number(args.toY) < 0)) throw new Error('Supply nonnegative image coordinates for the drag destination.');
  if (args.action === 'type') {
    if (Array.isArray(args.modifiers) && args.modifiers.length) throw new Error('Literal text cannot include held modifiers. Use key for shortcuts.');
    if (typeof args.text !== 'string' || args.text.length > screenInputPolicy.maximumTextLength) throw new Error('Supply at most 1000 UTF-16 units to type.');
  } else if (args.action === 'key') {
    if (!screenNavigationKeys.some(key => key === args.key)) throw new Error('Supply an available key and optional modifiers as separate fields.');
  } else if (args.action === 'scroll') {
    const deltas = [args.deltaX ?? 0, args.deltaY ?? 0];
    if (deltas.some(delta => !Number.isInteger(delta) || Math.abs(Number(delta)) > screenInputPolicy.maximumWheelSteps) || deltas.every(delta => delta === 0)) throw new Error('Supply nonzero integer wheel steps, at most 20 per axis. Positive deltaY scrolls down; positive deltaX scrolls right.');
  } else if (!['click', 'move', 'drag'].includes(String(args.action))) throw new Error('Supply an available screen action.');
}
