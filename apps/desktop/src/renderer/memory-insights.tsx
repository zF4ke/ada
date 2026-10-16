import { AnimatePresence } from 'motion/react';
import { DismissibleItem } from './design-system/dismissible-item.tsx';
import { useEffect, useRef, useState } from 'react';
import type { MemoryInsightPage } from '../../../../packages/protocol/src/memory-insights.ts';
import { IconButton, InlineNotice } from './design-system/components.tsx';

export function useMemoryInsights(ready: boolean, connectionEpoch: number) {
  const [page, setPage] = useState<MemoryInsightPage>({ items: [], nextCursor: null }), [after, setAfter] = useState(0);
  const [error, setError] = useState<string>(), [dismissing, setDismissing] = useState(false), generation = useRef(0);
  const acknowledged = useRef(new Set<string>());
  useEffect(() => {
    const current = ++generation.current;
    acknowledged.current.clear();
    setAfter(0); setPage({ items: [], nextCursor: null }); setError(undefined); setDismissing(false);
    return () => { if (current === generation.current) generation.current++; };
  }, [connectionEpoch]);
  useEffect(() => {
    if (!ready) return;
    let closed = false, timer: ReturnType<typeof setTimeout>;
    const current = generation.current;
    async function load() {
      try {
        const value = await window.ada.memoryInsights(after);
        if (!closed && current === generation.current) setPage({ ...value, items: value.items.filter(item => !acknowledged.current.has(item.id)) });
      } catch { /* Retained insights reload after the selected server reconnects. */ }
      finally { if (!closed) timer = setTimeout(() => void load(), 2000); }
    }
    void load();
    return () => { closed = true; clearTimeout(timer); };
  }, [ready, connectionEpoch, after]);
  async function dismiss(ids: string[], all = false) {
    const current = generation.current;
    setDismissing(true); setError(undefined);
    try {
      if (all) await window.ada.dismissAllInputs(ids);
      else await window.ada.dismissMemoryInsight(ids[0]!);
      if (current !== generation.current) return;
      for (const id of ids) acknowledged.current.add(id);
      setPage(value => ({ ...value, items: value.items.filter(item => !acknowledged.current.has(item.id)) }));
    } catch { if (current === generation.current) setError('Could not dismiss everything. Try again.'); }
    finally { if (current === generation.current) setDismissing(false); }
  }
  return { page, after, setAfter, error, dismissing, dismiss, dismissAll: () => dismiss(page.items.map(item => item.id), true) };
}

export function MemoryInsights({ insights, onInspect }: { insights: ReturnType<typeof useMemoryInsights>; onInspect(reference: { recordId: string; revisionId: string }): void }) {
  const { page, after, setAfter, error, dismissing, dismiss } = insights;
  return <>
    <AnimatePresence initial={false}>{page.items.map(insight => <DismissibleItem className="ada-response memory-insight" key={insight.id} data-insight-id={insight.id}>
      <div className="memory-insight-heading"><span className="response-author dreaming-label">Dreaming</span>
      <div className="message-actions">
        {insight.evidence.map((reference, index) => <IconButton icon="document" key={reference.recordId} label={insight.evidence.length === 1 ? 'Evidence' : `Evidence ${index + 1}`} onClick={() => onInspect(reference)} />)}
        <IconButton icon="archive" label="Dismiss insight" disabled={dismissing} onClick={() => void dismiss([insight.id])} />
      </div></div><p>{insight.text}</p>
    </DismissibleItem>)}</AnimatePresence>
    {(after > 0 || page.nextCursor !== null) && <li className="history-actions">
      {after > 0 && <button className="text-button" onClick={() => setAfter(0)}>First insights</button>}
      {page.nextCursor !== null && <button className="text-button" onClick={() => setAfter(page.nextCursor!)}>More insights</button>}
    </li>}
    {error && <li><InlineNotice tone="danger">{error}</InlineNotice></li>}
  </>;
}
