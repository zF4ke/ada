import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

const Expansion = createContext<{ expanded: boolean; change(value: boolean): Promise<void> } | null>(null);
export function WindowExpansion({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const compactScroll = useRef(new Map<HTMLElement, number>());
  const pendingScroll = useRef(new Map<HTMLElement, number>());
  useEffect(() => {
    let current = true, received = false;
    let frame = 0;
    const restore = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
      for (const [element, top] of pendingScroll.current) if (element.isConnected) element.scrollTop = top;
      pendingScroll.current.clear();
    }); }); };
    const stopSizing = window.ada.onWindowSizing(active => { if (active) cancelAnimationFrame(frame); else restore(); });
    const unsubscribe = window.ada.onWindowExpanded(value => { received = true; setExpanded(value); });
    void window.ada.windowExpanded().then(value => { if (current && !received) setExpanded(value); }).catch(() => {});
    return () => { current = false; unsubscribe(); stopSizing(); cancelAnimationFrame(frame); };
  }, []);
  async function change(value: boolean) {
    const positions = new Map<HTMLElement, number>();
    for (const element of document.querySelectorAll<HTMLElement>('body *')) {
      if (element.scrollTop > 0) positions.set(element, element.scrollTop);
    }
    if (value) compactScroll.current = new Map(positions);
    else for (const [element, top] of compactScroll.current) {
      if (element.isConnected && element.scrollHeight <= element.clientHeight) positions.set(element, top);
    }
    pendingScroll.current = positions;
    try { await window.ada.expandTaskThread(value, matchMedia('(prefers-reduced-motion: reduce)').matches); }
    catch (error) { pendingScroll.current.clear(); throw error; }
    setExpanded(value);
  }
  return <Expansion value={{ expanded, change }}>{children}</Expansion>;
}
export function useWindowExpansion() {
  const value = useContext(Expansion);
  if (!value) throw new Error('Window expansion is unavailable.');
  return value;
}
