import { useLayoutEffect, type RefObject } from 'react';

/** Measure intrinsic content, never the animated window, to avoid resize feedback. */
export function useContentSize(root: RefObject<HTMLElement | null>, field: RefObject<HTMLTextAreaElement | null>, draft: string) {
  useLayoutEffect(() => {
    if (!field.current) return;
    field.current.style.height = '0px';
    field.current.style.height = `${Math.min(144, Math.max(32, field.current.scrollHeight))}px`;
  }, [draft, field]);
  useLayoutEffect(() => {
    const input = field.current;
    if (!input) return;
    let width = input.clientWidth;
    const observer = new ResizeObserver(() => {
      if (input.clientWidth === width) return;
      width = input.clientWidth;
      input.style.height = '0px';
      input.style.height = `${Math.min(144, Math.max(32, input.scrollHeight))}px`;
    });
    observer.observe(input);
    return () => observer.disconnect();
  }, [field]);
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const composer = element.querySelector('.compose-area')!;
        const messages = element.querySelector('.messages');
        const height = composer.getBoundingClientRect().height + Math.min(messages?.scrollHeight ?? 0, 420) + 2;
        void window.ada.fitContent(height, motion.matches).catch(() => undefined);
      });
    };
    const observer = new ResizeObserver(measure);
    element.querySelectorAll('.compose-area, .messages').forEach(child => observer.observe(child));
    motion.addEventListener('change', measure);
    measure();
    return () => { observer.disconnect(); cancelAnimationFrame(frame); motion.removeEventListener('change', measure); };
  }, [root]);
}
