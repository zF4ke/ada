import { useEffect, useRef, useState } from 'react';
import type { InputKnowledge } from '../../../../packages/protocol/src/knowledge.ts';
import { IconButton, InlineNotice } from './design-system/components.tsx';
import './knowledge.css';

export function KnowledgeInspector({ id, sequence, onClose }: { id: string; sequence: number; onClose(): void }) {
  const [value, setValue] = useState<InputKnowledge>(), [error, setError] = useState<string>();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { close.current?.focus(); }, []);
  useEffect(() => {
    let current = true;
    void window.ada.inspectInput(id).then(value => { if (current) { setValue(value); setError(undefined); } }, () => { if (current) setError('Could not load the original source.'); });
    return () => { current = false; };
  }, [id, sequence]);
  return <section className="knowledge-panel" aria-label="Source details" role="region" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
    <div className="knowledge-panel-content">
      <header className="knowledge-heading"><span>Source details</span><IconButton ref={close} icon="close" label="Close source details" onClick={onClose} /></header>
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      {!value && !error && <p className="knowledge-status" role="status">Loading…</p>}
      {value && <>
        <article className="knowledge-entry"><div className="knowledge-caption"><span>Original</span><span>{value.source.origin} · {new Date(value.source.recordedAt).toLocaleString()}</span></div>
          <p>{value.source.content.kind === 'source' ? value.source.content.text : ''}</p>
        </article>
        {value.interpretations.map(record => <article className="knowledge-entry" key={record.recordId}>
          <div className="knowledge-caption"><span>Interpretation</span><span>Revision {record.number}</span></div>
          {record.content.kind === 'statement' && <><p>{record.content.text}</p><div className="knowledge-tags"><span>{record.content.mode}</span><span>{record.content.uncertainty}</span><span>{record.content.scope.mode} scope</span></div></>}
          {record.needsReview && <p className="knowledge-status">Evidence changed. Review pending.</p>}
          <details><summary>Source evidence</summary>{record.links.filter(link => link.span).map((link, index) => <blockquote key={index}>{link.span!.quote}</blockquote>)}</details>
        </article>)}
        {value.error ? <InlineNotice tone="danger">{value.error}</InlineNotice> : ['pending', 'interpreting', 'captured'].includes(value.handling) &&
          <p className="knowledge-status">{value.handling === 'captured' ? 'Saved without interpretation.' : value.handling === 'interpreting' ? 'Interpreting' : 'Saved. Interpretation pending.'}</p>}
      </>}
    </div>
  </section>;
}
