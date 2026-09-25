import { motion, useIsPresent, useReducedMotion, type HTMLMotionProps } from 'motion/react';
import type { Ref } from 'react';
import { panelSpring } from './disclosure.tsx';

/** The window owns height. Panel motion affects only content, never the composer. */
export function Panel({ ref, ...props }: HTMLMotionProps<'div'> & { ref?: Ref<HTMLDivElement> }) {
  const reduced = useReducedMotion(), present = useIsPresent();
  return <motion.div {...props} ref={ref} inert={!present}
    initial={{ opacity: 0, y: reduced ? 0 : -8 }} animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: reduced ? 0 : -4, transition: { duration: reduced ? 0 : .12 } }}
    transition={reduced ? { duration: 0 } : { ...panelSpring, opacity: { duration: .18 } }} />;
}
