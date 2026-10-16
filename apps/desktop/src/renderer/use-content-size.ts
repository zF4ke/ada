import { useLayoutEffect, type RefObject } from 'react';

/** Measure intrinsic content, never the animated window, to avoid resize feedback. */
export function useContentSize(root: RefObject<HTMLElement | null>, field: RefObject<HTMLTextAreaElement | null>, draft: string, contentRevision: string, openPanel?: 'screen' | 'models' | 'knowledge' | 'history' | 'costs' | 'tasks' | 'recovery' | 'toolkit' | 'memory' | 'devices', compact = false, contextOpen = false) {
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
    if (compact) return;
    const element = root.current;
    if (!element) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (element.querySelector('[data-dismissing=true]')) return;
        const composer = element.querySelector('.composer')!;
        const bar = element.querySelector('.model-bar')!;
        const barStyle = getComputedStyle(bar);
        const chrome = composer.getBoundingClientRect().height + bar.getBoundingClientRect().height + parseFloat(barStyle.marginTop) + parseFloat(barStyle.marginBottom);
        const notices = [...element.querySelectorAll('.compose-area > .inline-notice, .task-target, .screen-share-status, .connection-progress')].reduce((height, notice) => {
          const style = getComputedStyle(notice);
          return height + notice.getBoundingClientRect().height + parseFloat(style.marginTop) + parseFloat(style.marginBottom);
        }, 0);
        const panel = element.querySelector(openPanel === 'screen' ? '.screen-share-content' : openPanel === 'devices' ? '.devices-content' : openPanel === 'memory' ? '.memory-browser' : openPanel === 'toolkit' ? '.toolkit-content' : openPanel === 'recovery' ? '.recovery-content' : openPanel === 'costs' ? '.costs-content' : openPanel === 'tasks' ? '.tasks-view-content' : openPanel === 'knowledge' ? '.knowledge-panel-content' : openPanel === 'history' ? '.dismissed-panel-content' : '.model-panel-content');
        const messages = element.querySelector('.conversation-content');
        const navigation = openPanel === 'models' ? element.querySelector('.model-panel-navigation')?.getBoundingClientRect().height ?? 0 : 0;
        const body = openPanel ? Math.min((panel?.scrollHeight ?? 0) + navigation, 440) + 1 : messages?.scrollHeight ?? 0;
        const context = contextOpen ? (element.querySelector('.context-detail')?.getBoundingClientRect().height ?? 0) + 24 : 0;
        const height = chrome + notices + Math.max(body, context);
        const revision = `${contentRevision}/${openPanel ?? 'conversation'}`;
        const next = `${height}/${motion.matches}/${revision}`;
        if (next === lastFit) return;
        lastFit = next;
        void window.ada.fitContent(height, motion.matches, revision).catch(() => { if (lastFit === next) lastFit = ''; });
      });
    };
    let lastFit = '';
    const observer = new ResizeObserver(measure);
    const observe = () => {
      observer.disconnect();
      element.querySelectorAll('.composer, .model-bar, .context-detail, .screen-share-content, .model-panel-navigation, .model-panel-content, .model-panel [role=tabpanel], .knowledge-panel-content, .dismissed-panel-content, .costs-content, .tasks-view-content, .recovery-content, .toolkit-content, .memory-browser, .devices-content, .conversation-content, .compose-area > .inline-notice, .task-target, .screen-share-status, .connection-progress').forEach(child => observer.observe(child));
      measure();
    };
    const changes = new MutationObserver(observe);
    changes.observe(element, { childList: true, subtree: true });
    observe();
    motion.addEventListener('change', measure);
    measure();
    return () => { changes.disconnect(); observer.disconnect(); cancelAnimationFrame(frame); motion.removeEventListener('change', measure); };
  }, [root, openPanel, contentRevision, compact, contextOpen]);
}
