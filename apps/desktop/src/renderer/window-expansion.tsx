import { createContext, useContext, useState, type ReactNode } from 'react';

const Expansion = createContext<{ expanded: boolean; change(value: boolean): Promise<void> } | null>(null);
export function WindowExpansion({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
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
