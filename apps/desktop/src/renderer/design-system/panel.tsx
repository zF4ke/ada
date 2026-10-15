import { motion, useIsPresent, useReducedMotion, type HTMLMotionProps } from 'motion/react';
import { useLayoutEffect, useState, type Ref } from 'react';
import { panelSpring } from './disclosure.tsx';

/** The window owns height. Panel motion affects only content, never the composer. */
export function Panel({ ref, visible = true, onHidden, ...props }: HTMLMotionProps<'div'> & { ref?: Ref<HTMLDivElement>; visible?: boolean; onHidden?(): void }) {
  const reduced = useReducedMotion(), present = useIsPresent();
  const [hidden, setHidden] = useState(!visible);
  useLayoutEffect(() => { if (visible) setHidden(false); }, [visible]);
  return <motion.div {...props} ref={ref} hidden={hidden && !visible} aria-hidden={!visible || undefined} inert={!present || !visible}
    initial={{ opacity: 0, y: reduced ? 0 : -8 }} animate={{ opacity: visible ? 1 : 0, y: reduced || visible ? 0 : -4 }}
    onAnimationComplete={() => { if (!visible) { setHidden(true); onHidden?.(); } }}
    exit={{ opacity: 0, y: reduced ? 0 : -4, transition: { duration: reduced ? 0 : .12 } }}
    transition={reduced ? { duration: 0 } : { ...panelSpring, opacity: { duration: .18 } }} />;
}
