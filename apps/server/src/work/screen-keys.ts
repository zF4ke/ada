export const screenModifiers = ['Control', 'Shift', 'Alt', 'Windows'] as const;
export const screenNavigationKeys = ['Escape', 'Enter', 'Tab', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Backspace', 'Delete', 'Insert', 'CapsLock', 'PrintScreen', 'Pause', 'ScrollLock', 'NumLock',
  ...Array.from({ length: 24 }, (_, index) => `F${index + 1}`),
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 'Comma', 'Period', 'Slash', 'Backslash', 'Semicolon', 'Quote', 'Minus', 'Equal', 'BracketLeft', 'BracketRight', 'Backquote',
  ...Array.from({ length: 10 }, (_, index) => `Numpad${index}`), 'NumpadAdd', 'NumpadSubtract', 'NumpadMultiply', 'NumpadDivide', 'NumpadDecimal', 'NumpadEnter'] as const;
