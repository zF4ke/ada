import { useEffect } from 'react';

const regions = '.conversation, .model-panel-scroll, .task-thread-reader, .dismissed-panel, .screen-share-panel, .destination-panel, .knowledge-panel, .share-companion-replies, .recall-reader';

/** Retain existing scrollbars; reveal newly needed thumbs after native motion settles. */
export function useResizeScrollbars() {
  useEffect(() => {
    const previous = new Map<Element, boolean>();
    let active = false, timer: ReturnType<typeof setTimeout>, frame = 0;
    const elements = () => [...document.querySelectorAll<HTMLElement>(regions)].filter(element => element.clientHeight > 0);
    const remember = () => {
      if (active) return;
      const current = elements();
      for (const element of previous.keys()) if (!current.includes(element as HTMLElement)) previous.delete(element);
      for (const element of current) previous.set(element, element.scrollHeight > element.clientHeight);
    };
    const quiet = () => {
      for (const element of elements()) if (!element.dataset.scrollbarPending && !element.dataset.scrollbarExisting) {
        if (previous.get(element)) element.dataset.scrollbarExisting = 'true'; else element.dataset.scrollbarPending = 'true';
      }
    };
    const refresh = () => { if (active) quiet(); clearTimeout(timer); timer = setTimeout(remember, 100); };
    const unsubscribe = window.ada.onWindowSizing(value => {
      cancelAnimationFrame(frame); active = value;
      if (value) {
        quiet();
      } else {
        frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
          if (active) return;
          document.querySelectorAll<HTMLElement>('[data-scrollbar-pending], [data-scrollbar-existing]').forEach(element => { delete element.dataset.scrollbarPending; delete element.dataset.scrollbarExisting; });
          remember();
        }); });
      }
    });
    const observer = new MutationObserver(refresh);
    observer.observe(document.body, { childList: true, subtree: true });
    window.addEventListener('resize', refresh); remember();
    return () => { unsubscribe(); observer.disconnect(); window.removeEventListener('resize', refresh); clearTimeout(timer); cancelAnimationFrame(frame); document.querySelectorAll<HTMLElement>('[data-scrollbar-pending], [data-scrollbar-existing]').forEach(element => { delete element.dataset.scrollbarPending; delete element.dataset.scrollbarExisting; }); };
  }, []);
}
