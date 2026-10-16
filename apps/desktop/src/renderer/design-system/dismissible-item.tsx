import { usePresence } from 'motion/react';
import { useLayoutEffect, useRef, type ComponentProps } from 'react';

export function DismissibleItem({ initial: _initial, ...props }: ComponentProps<'li'> & { initial?: false }) {
  const [present, remove] = usePresence(), element = useRef<HTMLLIElement>(null);
  const complete = useRef(remove);
  useLayoutEffect(() => { complete.current = remove; }, [remove]);
  useLayoutEffect(() => {
    const row = element.current;
    if (present || !row) return;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    if (reduced.matches) {
      let cancelled = false;
      // Presence parents finish their exit bookkeeping after child layout effects.
      queueMicrotask(() => { if (!cancelled) complete.current?.(); });
      return () => { cancelled = true; };
    }
    const style = getComputedStyle(row);
    const from = { height: style.height, paddingTop: style.paddingTop, paddingBottom: style.paddingBottom, marginTop: style.marginTop, marginBottom: style.marginBottom, borderTopWidth: style.borderTopWidth, borderBottomWidth: style.borderBottomWidth };
    let collapse: Animation | undefined, fade: Animation | undefined;
    // Read every exiting row before starting any animation writes in the next frame.
    const frame = requestAnimationFrame(() => {
      collapse = row.animate([from,
        { height: '0px', paddingTop: '0px', paddingBottom: '0px', marginTop: '0px', marginBottom: '0px', borderTopWidth: '0px', borderBottomWidth: '0px' },
      ], { duration: 240, easing: 'cubic-bezier(.22,1,.36,1)', fill: 'forwards' });
      fade = row.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, fill: 'forwards' });
      void collapse.finished.then(() => complete.current?.(), () => {});
    });
    const preferenceChanged = () => { if (reduced.matches) { cancelAnimationFrame(frame); collapse?.cancel(); fade?.cancel(); complete.current?.(); } };
    reduced.addEventListener('change', preferenceChanged);
    return () => { reduced.removeEventListener('change', preferenceChanged); cancelAnimationFrame(frame); collapse?.cancel(); fade?.cancel(); };
  }, [present]);
  return <li {...props} ref={element} inert={!present} data-dismissing={!present || undefined}
    style={{ ...props.style, ...(!present ? { overflow: 'hidden', pointerEvents: 'none' } : {}) }} />;
}
