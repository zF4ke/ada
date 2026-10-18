import { useEffect, useRef, useState } from 'react';
import { emptyThreadPages, mergeEarlierThread, mergeLatestThread, type ThreadGap } from './task-thread-pages.ts';

const refreshMs = 3000;
export function useTaskThread(taskId: string, beforePrepend: () => void) {
  const [pages, setPages] = useState(emptyThreadPages), [error, setError] = useState<string>(), [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string>();
  const failedGap = useRef<ThreadGap | undefined>(undefined);
  const generation = useRef(0), fetching = useRef(false), refresh = useRef<() => Promise<void>>(async () => {});
  const loaded = useRef(pages); loaded.current = pages;
  useEffect(() => {
    const epoch = ++generation.current;
    fetching.current = false; setPages(emptyThreadPages()); setLoading(true); setError(undefined); setHistoryError(undefined);
    refresh.current = async () => {
      if (fetching.current) return;
      fetching.current = true; setLoading(true);
      try {
        const page = await window.ada.taskThread(taskId);
        if (generation.current !== epoch) return;
        setPages(previous => mergeLatestThread(previous, page)); setError(undefined);
        const watch = loaded.current.items.filter(item => item.outcome === 'pending' && !page.items.some(next => next.id === item.id)).slice(0, 30).map(item => item.id);
        if (watch.length) {
          const updates = await window.ada.taskThread(taskId, undefined, watch);
          if (generation.current === epoch) setPages(previous => mergeLatestThread(previous, updates));
        }
      } catch { if (generation.current === epoch) setError('Could not load task activity.'); }
      finally { if (generation.current === epoch) { fetching.current = false; setLoading(false); } }
    };
    void refresh.current(); const timer = window.setInterval(() => void refresh.current(), refreshMs);
    return () => { generation.current++; window.clearInterval(timer); };
  }, [taskId]);
  async function earlier(gap?: ThreadGap) {
    const before = gap?.before ?? pages.older, epoch = generation.current;
    if (before === null || fetching.current) return;
    fetching.current = true; setLoading(true); setHistoryError(undefined);
    try {
      const page = await window.ada.taskThread(taskId, before);
      if (generation.current !== epoch) return;
      beforePrepend(); setPages(previous => mergeEarlierThread(previous, page, gap)); setError(undefined);
    } catch { if (generation.current === epoch) { failedGap.current = gap; setHistoryError('Could not load earlier activity.'); } }
    finally { if (generation.current === epoch) { fetching.current = false; setLoading(false); } }
  }
  return { ...pages, error: historyError ?? error, loading, earlier, retry: () => historyError ? earlier(failedGap.current) : refresh.current() };
}
