import { useEffect, useRef, useState } from 'react';
import type { InputKnowledge, KnowledgeRevision, KnowledgeReference } from '../../../../packages/protocol/src/knowledge.ts';
import { IconButton, InlineNotice } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import { Panel } from './design-system/panel.tsx';
import './knowledge.css';
import { KnowledgeNeighborhoodView } from './knowledge-neighborhood.tsx';
import { KnowledgeDeletion } from './knowledge-deletion.tsx';
import { AnimatePresence } from 'motion/react';
import { KnowledgeHistory } from './knowledge-history.tsx';
import { KnowledgeProcessing } from './knowledge-processing.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';

function Interpretation({ record, references }: { record: KnowledgeRevision; references: KnowledgeReference[] }) {
  const value = record.content;
  const linked = record.links.filter(link => ['participant', 'member', 'choice', 'outcome', 'feedback'].includes(link.role));
  return <>
    {(value.kind === 'statement' || value.kind === 'source') && <p>{value.text}</p>}
    {value.kind === 'relationship' && <><h3>{value.relation}</h3><p>{value.description}</p></>}
    {value.kind === 'experience' && <><p>{value.summary}</p><div className="knowledge-tags"><span>Attribution {value.attribution}</span><span>{value.attempts.length} observed attempts</span></div></>}
    {(value.kind === 'group' || value.kind === 'asset') && <><h3>{value.name}</h3><p>{value.purpose}</p></>}
    {value.kind === 'group' && <p className="knowledge-status">Ability evidence {value.abilityEvidence}</p>}
    {value.kind === 'asset' && <p className="knowledge-status">{value.mediaType} / {value.bytes.toLocaleString()} bytes</p>}
    {'scope' in value && <>
      <div className="knowledge-tags">
        {value.kind === 'statement' ? <><span>{value.mode}</span><span>{value.uncertainty}</span></> : <span>{value.state}</span>}
        <span>{value.scope.mode} scope</span><span>{value.scope.basis}</span>
      </div>
      {value.scope.description && <p>{value.scope.description}</p>}
    </>}
    {linked.length > 0 && <Disclosure title={value.kind === 'relationship' ? 'Participants' : value.kind === 'group' ? 'Members' : 'Related evidence'}>
      <ul className="knowledge-references">{linked.map((link, index) => <li key={index}>
        <span>{references.find(ref => ref.recordId === link.recordId && (!link.revisionId || ref.revisionId === link.revisionId))?.label ?? 'Unavailable record'}</span>
        <small>{link.role}</small>
      </li>)}</ul>
    </Disclosure>}
  </>;
}

export function KnowledgeInspector({ id, revisionId, sequence, onClose }: { id: string; revisionId?: string; sequence: number; onClose(): void }) {
  const [value, setValue] = useState<InputKnowledge>(), [error, setError] = useState<string>(), [retry, setRetry] = useState(0);
  const [deleting, setDeleting] = useState(false), [deleted, setDeleted] = useState(false);
  const [view, setView] = useState<'content' | 'history' | 'processing' | 'connections'>('content');
  const deleteTrigger = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { close.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    if (deleting || deleted) return;
    let current = true;
    const reading = revisionId ? window.ada.knowledgeRecord(id, revisionId).then(source => ({ source, interpretations: [], references: [], handling: 'evidence' })) : window.ada.inspectInput(id);
    void reading.then(value => { if (current) { setValue(value); setError(undefined); } }, () => { if (current) setError('Could not load the original source.'); });
    return () => { current = false; };
  }, [id, revisionId, sequence, deleting, deleted, retry]);
  return <Panel className="knowledge-panel" aria-label="Source details" role="region" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
    <div className="knowledge-panel-content">
      <header className="knowledge-heading"><span>Source details</span><IconButton ref={close} icon="close" label="Close source details" onClick={onClose} /></header>
      {error && !deleting && <InlineNotice tone="danger">{error}<button onClick={() => { setError(undefined); setRetry(value => value + 1); }}>Retry</button></InlineNotice>}
      {!value && !error && !deleted && <p className="knowledge-status" role="status">Loading source…</p>}
      {value && !deleted && <>
        <ViewTabs<typeof view> label="Source views" value={view} options={[{ id: 'content', label: 'Content' }, { id: 'history', label: 'History' }, { id: 'processing', label: 'Processing' }, { id: 'connections', label: 'Connections' }]} onChange={setView} />
        <div hidden={view !== 'content'}>
        <article className="knowledge-entry"><div className="knowledge-caption"><span>Original <span className="knowledge-origin">{value.source.origin}</span></span><time>{new Date(value.source.recordedAt).toLocaleString()}</time></div>
          {value.source.content.kind === 'source' ? <p>{value.source.content.text}</p> : <Interpretation record={value.source} references={value.references ?? []} />}
        </article>
        {value.interpretations.map(record => <article className="knowledge-entry" key={record.recordId}>
          <div className="knowledge-caption"><span>{({ source: 'Source', statement: 'Interpretation', relationship: 'Relationship', experience: 'Experience', asset: 'Asset', group: 'Group' })[record.kind]}</span><span>Revision {record.number}</span></div>
          <Interpretation record={record} references={value.references ?? []} />
          {record.needsReview && <p className="knowledge-status">Evidence changed. Review pending.</p>}
          <Disclosure title="Source evidence">{record.links.filter(link => link.span).map((link, index) => <blockquote key={index}>{link.span!.quote}</blockquote>)}</Disclosure>
        </article>)}
        {value.error ? <InlineNotice tone="danger">{value.error}</InlineNotice> : ['pending', 'interpreting', 'captured'].includes(value.handling) &&
          <p className="knowledge-status">{value.handling === 'captured' ? 'Saved without interpretation.' : value.handling === 'interpreting' ? 'Interpreting' : 'Saved. Interpretation pending.'}</p>}
        </div>
        {view !== 'content' && <div className="knowledge-tab-body">
          {view === 'history' && <KnowledgeHistory recordId={value.source.recordId} sequence={sequence} />}
          {view === 'processing' && <KnowledgeProcessing recordId={value.source.recordId} />}
          {view === 'connections' && <KnowledgeNeighborhoodView rootId={value.source.recordId} sequence={sequence} />}
        </div>}
      </>}
      {value && !deleting && !deleted && <div className="knowledge-delete-action"><button ref={deleteTrigger} onClick={() => setDeleting(true)}>Delete source…</button></div>}
      <AnimatePresence>{deleting && value && <KnowledgeDeletion root={value.source.recordId} onDeleted={() => { setDeleted(true); setError(undefined); }} onCancel={() => {
        if (deleted) onClose(); else { setDeleting(false); requestAnimationFrame(() => deleteTrigger.current?.focus()); }
      }} />}</AnimatePresence>
    </div>
  </Panel>;
}
