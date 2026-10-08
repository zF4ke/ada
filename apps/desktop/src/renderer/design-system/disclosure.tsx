import { useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { Icon } from './components.tsx';

export const panelSpring = { type: 'spring', stiffness: 420, damping: 34, mass: 1 } as const;

function DisclosureBody({ id, children }: { id: string; children: ReactNode }) {
  const present = useIsPresent(), reduced = useReducedMotion();
  const content = useRef<HTMLDivElement>(null), [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    if (!present || !content.current) return;
    const measure = () => { const next = content.current!.getBoundingClientRect().height; setHeight(previous => Math.abs(previous - next) < .5 ? previous : next); };
    measure(); const observer = new ResizeObserver(measure); observer.observe(content.current);
    return () => observer.disconnect();
  }, [present]);
  return <motion.div id={id} className="disclosure-clip" inert={!present}
    initial={{ height: reduced ? 'auto' : 0, opacity: 0 }} animate={{ height: reduced ? 'auto' : height, opacity: 1 }}
    exit={{ height: reduced ? 'auto' : 0, opacity: 0 }}
    transition={reduced ? { duration: 0 } : { ...panelSpring, opacity: { duration: .16 } }}>
    <div ref={content} className="disclosure-content">{children}</div>
  </motion.div>;
}

/** One disclosure treatment for settings and evidence, including its exit. */
export function Disclosure({ title, children, className = '', open: controlled, onOpenChange, defaultOpen = false, triggerRef, triggerLabel }: {
  title: ReactNode; children: ReactNode; className?: string; open?: boolean; defaultOpen?: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  triggerLabel?: string;
  onOpenChange?(open: boolean): void;
}) {
  const [local, setLocal] = useState(defaultOpen);
  const open = controlled ?? local;
  const id = useId();
  return <section className={`disclosure ${className}`} data-open={open}>
    <button ref={triggerRef} type="button" className="disclosure-trigger" aria-expanded={open} aria-controls={id} aria-label={triggerLabel}
      onClick={() => { setLocal(!open); onOpenChange?.(!open); }}>
      <span>{title}</span><Icon name="chevron" />
    </button>
    <AnimatePresence initial={false}>
      {open && <DisclosureBody key="content" id={id}>{children}</DisclosureBody>}
    </AnimatePresence>
  </section>;
}
