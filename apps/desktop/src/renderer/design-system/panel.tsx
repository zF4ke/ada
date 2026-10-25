import { motion, useIsPresent, useReducedMotion, type HTMLMotionProps } from 'motion/react';
import { useLayoutEffect, useState, type Ref } from 'react';

/** The window owns height. Panel motion affects only content, never the composer. */
export function Panel({ ref, visible = true, onHidden, ...props }: HTMLMotionProps<'div'> & { ref?: Ref<HTMLDivElement>; visible?: boolean; onHidden?(): void }) {
  const reduced = useReducedMotion(), present = useIsPresent();
  const [hidden, setHidden] = useState(!visible);
  useLayoutEffect(() => { if (visible) setHidden(false); }, [visible]);
  return <motion.div {...props} ref={ref} hidden={hidden && !visible} aria-hidden={!visible || undefined} inert={!present || !visible}
    initial={{ opacity: 0 }} animate={{ opacity: visible ? 1 : 0 }}
    onAnimationComplete={() => { if (!visible) { setHidden(true); onHidden?.(); } }}
    exit={{ opacity: 0, transition: { duration: reduced ? 0 : .1 } }}
    transition={{ duration: reduced ? 0 : .14, ease: 'easeOut' }} />;
}
