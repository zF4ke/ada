import { useEffect, useRef, useState } from 'react';
import type { MemoryInsightPage } from '../../../../packages/protocol/src/memory-insights.ts';
import { Icon, IconButton, InlineNotice } from './design-system/components.tsx';

export function MemoryInsights({ ready, connectionEpoch, onInspect }: { ready: boolean; connectionEpoch: number; onInspect(reference: { recordId: string; revisionId: string }): void }) {
  const [page, setPage] = useState<MemoryInsightPage>({ items: [], nextCursor: null }), [after, setAfter] = useState(0);
  const [error, setError] = useState<string>(), generation = useRef(0);
  useEffect(() => {
    const current = ++generation.current;
    setAfter(0); setPage({ items: [], nextCursor: null }); setError(undefined);
    return () => { if (current === generation.current) generation.current++; };
  }, [connectionEpoch]);
  useEffect(() => {
    if (!ready) return;
    let closed = false, timer: ReturnType<typeof setTimeout>;
    const current = generation.current;
    async function load() {
      try {
        const value = await window.ada.memoryInsights(after);
        if (!closed && current === generation.current) { setPage(value); setError(undefined); }
      } catch { /* Retained insights reload after the selected server reconnects. */ }
      finally { if (!closed) timer = setTimeout(() => void load(), 2000); }
    }
    void load();
    return () => { closed = true; clearTimeout(timer); };
  }, [ready, connectionEpoch, after]);
  return <>
    {page.items.map(insight => <li className="ada-response memory-insight" key={insight.id} data-insight-id={insight.id}>
      <span className="response-author">Ada</span><p>{insight.text}</p>
      <div className="message-actions">
        {insight.evidence.map((reference, index) => <button className="text-button" key={reference.recordId} onClick={() => onInspect(reference)}><Icon name="document" />{insight.evidence.length === 1 ? 'Evidence' : `Evidence ${index + 1}`}</button>)}
        <IconButton icon="close" label="Dismiss insight" onClick={() => {
          const current = generation.current;
          void window.ada.dismissMemoryInsight(insight.id).then(() => {
            if (current === generation.current) setPage(value => ({ ...value, items: value.items.filter(item => item.id !== insight.id) }));
          }).catch(() => { if (current === generation.current) setError('Could not dismiss this insight.'); });
        }} />
      </div>
    </li>)}
    {(after > 0 || page.nextCursor !== null) && <li className="history-actions">
      {after > 0 && <button className="text-button" onClick={() => setAfter(0)}>First insights</button>}
      {page.nextCursor !== null && <button className="text-button" onClick={() => setAfter(page.nextCursor!)}>More insights</button>}
    </li>}
    {error && <li><InlineNotice tone="danger">{error}</InlineNotice></li>}
  </>;
}
