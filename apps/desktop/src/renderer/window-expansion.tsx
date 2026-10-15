import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

const Expansion = createContext<{ expanded: boolean; change(value: boolean): Promise<void> } | null>(null);
export function WindowExpansion({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    let current = true, received = false;
    const unsubscribe = window.ada.onWindowExpanded(value => { received = true; setExpanded(value); });
    void window.ada.windowExpanded().then(value => { if (current && !received) setExpanded(value); }).catch(() => {});
    return () => { current = false; unsubscribe(); };
  }, []);
  async function change(value: boolean) {
    await window.ada.expandTaskThread(value, matchMedia('(prefers-reduced-motion: reduce)').matches);
    setExpanded(value);
  }
  return <Expansion value={{ expanded, change }}>{children}</Expansion>;
}
export function useWindowExpansion() {
  const value = useContext(Expansion);
  if (!value) throw new Error('Window expansion is unavailable.');
  return value;
}
