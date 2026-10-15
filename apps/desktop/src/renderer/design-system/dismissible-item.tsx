import { motion, useIsPresent, useReducedMotion, type HTMLMotionProps } from 'motion/react';

export function DismissibleItem(props: HTMLMotionProps<'li'>) {
  const present = useIsPresent(), reduced = useReducedMotion();
  return <motion.li {...props} inert={!present} data-dismissing={!present || undefined} initial={false}
    animate={{ height: 'auto', opacity: 1 }}
    exit={{ height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0, borderTopWidth: 0, borderBottomWidth: 0 }}
    style={{ ...props.style, ...(!present ? { overflow: 'hidden', pointerEvents: 'none' } : {}) }}
    transition={{ duration: reduced ? 0 : .24, ease: [.22, 1, .36, 1], opacity: { duration: reduced ? 0 : .14 } }} />;
}
