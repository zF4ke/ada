import { useEffect, useId, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { KnowledgeRevision } from '../../../../packages/protocol/src/knowledge.ts';
import { InlineNotice } from './design-system/components.tsx';
import { KnowledgeHistory, RevisionContent } from './knowledge-history.tsx';
import { KnowledgeProcessing } from './knowledge-processing.tsx';
import { KnowledgeNeighborhoodView } from './knowledge-neighborhood.tsx';

const views = ['Content', 'Revision history', 'Processing', 'Connections'] as const;
function RecordContent({ id, revision, ready, connectionEpoch }: { id: string; revision: string; ready: boolean; connectionEpoch: number }) {
  const [record, setRecord] = useState<KnowledgeRevision>(), [error, setError] = useState<string>();
  useEffect(() => {
    let alive = true;
    setRecord(undefined); setError(undefined); if (!ready) return;
    void window.ada.knowledgeRecord(id, revision).then(value => { if (alive) setRecord(value); }, () => { if (alive) setError('Could not load this record.'); });
    return () => { alive = false; };
  }, [id, revision, ready, connectionEpoch]);
  return error ? <InlineNotice tone="danger">{error}</InlineNotice> : record ? <RevisionContent record={record} /> : ready ? <p role="status">Loading record...</p> : null;
}

export function MemoryInspection({ id, revision, sequence, ready, connectionEpoch }: { id: string; revision: string; sequence: number; ready: boolean; connectionEpoch: number }) {
  const [view, setView] = useState<typeof views[number]>('Content'), panel = useId(), reduced = useReducedMotion();
  return <>
    <div className="memory-inspection-tabs" role="tablist" aria-label="Record details" onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? views.length - 1 : (views.indexOf(view) + (event.key === 'ArrowRight' ? 1 : views.length - 1)) % views.length;
      setView(views[index]!); event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[index]?.focus();
    }}>
      {views.map((label, index) => <button type="button" key={label} id={`${panel}-tab-${index}`} role="tab" aria-selected={view === label} aria-controls={panel} tabIndex={view === label ? 0 : -1} onClick={() => setView(label)}>{label}</button>)}
    </div>
    <motion.div key={view} id={panel} role="tabpanel" aria-labelledby={`${panel}-tab-${views.indexOf(view)}`} className="memory-inspection-body"
      initial={reduced ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: reduced ? 0 : .16 }}>
      {view === 'Content' ? <RecordContent id={id} revision={revision} ready={ready} connectionEpoch={connectionEpoch} />
        : view === 'Revision history' ? <KnowledgeHistory recordId={id} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} />
        : view === 'Processing' ? <KnowledgeProcessing recordId={id} ready={ready} connectionEpoch={connectionEpoch} />
        : <KnowledgeNeighborhoodView rootId={id} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} />}
    </motion.div>
  </>;
}
