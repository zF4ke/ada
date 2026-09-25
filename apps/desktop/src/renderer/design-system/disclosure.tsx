import { useId, useState, type ReactNode, type Ref } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { Icon } from './components.tsx';

export const panelSpring = { type: 'spring', stiffness: 420, damping: 34, mass: 1 } as const;

function DisclosureBody({ id, children }: { id: string; children: ReactNode }) {
  const present = useIsPresent(), reduced = useReducedMotion();
  return <motion.div id={id} className="disclosure-clip" inert={!present}
    initial={{ height: reduced ? 'auto' : 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }}
    exit={{ height: reduced ? 'auto' : 0, opacity: 0 }}
    transition={reduced ? { duration: 0 } : { ...panelSpring, opacity: { duration: .16 } }}>
    <div className="disclosure-content">{children}</div>
  </motion.div>;
}

/** One disclosure treatment for settings and evidence, including its exit. */
export function Disclosure({ title, children, className = '', open: controlled, onOpenChange, defaultOpen = false, triggerRef }: {
  title: ReactNode; children: ReactNode; className?: string; open?: boolean; defaultOpen?: boolean;
  triggerRef?: Ref<HTMLButtonElement>;
  onOpenChange?(open: boolean): void;
}) {
  const [local, setLocal] = useState(defaultOpen);
  const open = controlled ?? local;
  const id = useId();
  return <section className={`disclosure ${className}`} data-open={open}>
    <button ref={triggerRef} type="button" className="disclosure-trigger" aria-expanded={open} aria-controls={id}
      onClick={() => { setLocal(!open); onOpenChange?.(!open); }}>
      <span>{title}</span><Icon name="chevron" />
    </button>
    <AnimatePresence initial={false}>
      {open && <DisclosureBody key="content" id={id}>{children}</DisclosureBody>}
    </AnimatePresence>
  </section>;
}
