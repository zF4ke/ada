/** Navigation stays scoped to the freshly observed foreground window. */
export const screenNavigationKeys = ['Escape', 'Enter', 'Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete'] as const;
export const screenInputPolicy = { maximumWheelSteps: 20, maximumTextLength: 1000 } as const;

export function validateScreenInput(args: Record<string, unknown>) {
  if (args.action === 'click' || args.action === 'scroll') {
    if (!Number.isInteger(args.x) || Number(args.x) < 0 || !Number.isInteger(args.y) || Number(args.y) < 0) throw new Error('Supply nonnegative image coordinates for the input target.');
  }
  if (args.action === 'type') {
    if (typeof args.text !== 'string' || args.text.length > screenInputPolicy.maximumTextLength) throw new Error('Supply at most 1000 UTF-16 units to type.');
  } else if (args.action === 'key') {
    if (!screenNavigationKeys.some(key => key === args.key)) throw new Error('Supply an available navigation key. Keyboard shortcuts are not supported.');
  } else if (args.action === 'scroll') {
    const deltas = [args.deltaX ?? 0, args.deltaY ?? 0];
    if (deltas.some(delta => !Number.isInteger(delta) || Math.abs(Number(delta)) > screenInputPolicy.maximumWheelSteps) || deltas.every(delta => delta === 0)) throw new Error('Supply nonzero integer wheel steps, at most 20 per axis. Positive deltaY scrolls down; positive deltaX scrolls right.');
  } else if (args.action !== 'click') throw new Error('Supply an available screen action.');
}
