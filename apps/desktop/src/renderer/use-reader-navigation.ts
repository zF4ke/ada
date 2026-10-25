import { useLayoutEffect, useRef, useState } from 'react';

function scrollingParent(element: Element | null): HTMLElement | undefined {
  for (let current = element?.parentElement; current; current = current.parentElement) if (/(auto|scroll)/.test(getComputedStyle(current).overflowY)) return current;
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : undefined;
}

/** A detail page returns to its initiating row without moving the reader's place. */
export function useReaderNavigation<T>(key: (value: T) => string) {
  const [value, setValue] = useState<T>();
  const position = useRef<{ scroller?: HTMLElement; top: number; trigger: string } | undefined>(undefined);
  useLayoutEffect(() => {
    const previous = position.current;
    if (!previous) return;
    if (value !== undefined) { if (previous.scroller?.isConnected) previous.scroller.scrollTop = 0; return; }
    if (previous.scroller?.isConnected) previous.scroller.scrollTop = previous.top;
    document.querySelector<HTMLElement>(`[data-reader-trigger="${CSS.escape(previous.trigger)}"]`)?.focus({ preventScroll: true });
    position.current = undefined;
  }, [value]);
  return { value, open(next: T) {
    const trigger = key(next), element = document.querySelector<HTMLElement>(`[data-reader-trigger="${CSS.escape(trigger)}"]`), scroller = scrollingParent(element);
    position.current = { scroller, top: scroller?.scrollTop ?? 0, trigger }; setValue(next);
  }, close() { setValue(undefined); } };
}
