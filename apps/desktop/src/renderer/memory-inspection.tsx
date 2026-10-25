import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { KnowledgeRevision } from '../../../../packages/protocol/src/knowledge.ts';
import { InlineNotice } from './design-system/components.tsx';
import { KnowledgeHistory, RevisionContent } from './knowledge-history.tsx';
import { KnowledgeProcessing } from './knowledge-processing.tsx';
import { KnowledgeNeighborhoodView } from './knowledge-neighborhood.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';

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
  const [view, setView] = useState<typeof views[number]>('Content'), reduced = useReducedMotion();
  return <>
    <ViewTabs<typeof view> label="Record details" value={view} onChange={setView} options={views.map(label => ({ id: label, label: label === 'Revision history' ? 'History' : label }))} />
    <motion.div key={view} role="tabpanel" aria-label={view} className="memory-inspection-body"
      initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: reduced ? 0 : .14 }}>
      {view === 'Content' ? <RecordContent id={id} revision={revision} ready={ready} connectionEpoch={connectionEpoch} />
        : view === 'Revision history' ? <KnowledgeHistory recordId={id} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} />
        : view === 'Processing' ? <KnowledgeProcessing recordId={id} ready={ready} connectionEpoch={connectionEpoch} />
        : <KnowledgeNeighborhoodView rootId={id} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} />}
    </motion.div>
  </>;
}
