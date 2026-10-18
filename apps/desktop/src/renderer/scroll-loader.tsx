import { useEffect, useRef } from 'react';
import { TextButton } from './design-system/components.tsx';

/** Observe the boundary through every scrolling ancestor, including nested readers. */
export function ScrollLoader({ cursor, busy = false, error, load, label = 'Loading earlier items…' }: {
  cursor: string | number | null | undefined; busy?: boolean; error?: string; load(): void | Promise<void>; label?: string;
}) {
  const marker = useRef<HTMLDivElement>(null), attempted = useRef<string | number | undefined>(undefined);
  const action = useRef(load); action.current = load;
  useEffect(() => {
    const element = marker.current;
    if (cursor === null || cursor === undefined) { attempted.current = undefined; return; }
    if (!element || busy || error) return;
    const observer = new IntersectionObserver(entries => {
      const entry = entries[0];
      if (!entry?.isIntersecting) { attempted.current = undefined; return; }
      if (attempted.current === cursor || !element.getClientRects().length) return;
      attempted.current = cursor;
      void action.current();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [cursor, busy, error]);
  if (cursor === null || cursor === undefined) return null;
  return <div ref={marker} className="scroll-loader" data-scroll-cursor={cursor}>
    {busy && <span role="status">{label}</span>}
    {error && <><span role="alert">{error}</span><TextButton onClick={() => { attempted.current = undefined; void load(); }}>Retry</TextButton></>}
  </div>;
}
