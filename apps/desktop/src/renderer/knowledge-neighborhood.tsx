import { useEffect, useId, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { KnowledgeKind, KnowledgeLink, KnowledgeNeighborhood } from '../../../../packages/protocol/src/knowledge.ts';
import { Icon, IconButton, InlineNotice, type IconName } from './design-system/components.tsx';
import { Disclosure, panelSpring } from './design-system/disclosure.tsx';
import './knowledge-neighborhood.css';

const kinds: Record<KnowledgeKind, { icon: IconName; label: string }> = {
  source: { icon: 'document', label: 'Source' }, statement: { icon: 'conversation', label: 'Interpretation' },
  relationship: { icon: 'connections', label: 'Relationship' }, experience: { icon: 'history', label: 'Experience' },
  asset: { icon: 'document', label: 'Asset' }, group: { icon: 'group', label: 'Group' },
};
const roles: Record<KnowledgeLink['role'], string> = { derived_from: 'Source evidence', supports: 'Support', challenges: 'Challenge', supersedes: 'Supersedes',
  qualifies: 'Qualification', participant: 'Participant', choice: 'Choice', outcome: 'Outcome', feedback: 'Feedback', member: 'Member', related: 'Related' };
type Focus = { id: string; revision?: string; after: number };

export function KnowledgeNeighborhoodView({ rootId, rootRevision, sequence, selectedRevisions = [], ready = true, connectionEpoch = 0 }: { rootId: string; rootRevision?: string; sequence: number; selectedRevisions?: string[]; ready?: boolean; connectionEpoch?: number }) {
  const [focus, setFocus] = useState<Focus>({ id: rootId, revision: rootRevision, after: 0 }), [trail, setTrail] = useState<Focus[]>([]);
  const [value, setValue] = useState<KnowledgeNeighborhood>(), [error, setError] = useState<string>(), [retry, setRetry] = useState(0);
  const reduced = useReducedMotion(), arrow = useId().replaceAll(':', '');
  const region = useRef<HTMLElement>(null);
  useEffect(() => {
    let current = true;
    setError(undefined); if (!ready) return;
    if (document.activeElement !== region.current && region.current?.contains(document.activeElement)) region.current.focus({ preventScroll: true });
    void window.ada.knowledgeNeighborhood(focus.id, focus.revision, focus.after).then(result => { if (current) setValue(result); }, () => { if (current) { setValue(undefined); setError('Could not load these connections.'); } });
    return () => { current = false; };
  }, [focus, sequence, retry, ready, connectionEpoch]);
  function navigate(next: Focus) { region.current?.focus({ preventScroll: true }); setTrail(previous => [...previous, focus]); setFocus(next); }
  const neighbors = value?.nodes.filter(node => node.revisionId !== value.focus.revisionId) ?? [];
  const positions = new Map(neighbors.map((node, index) => [node.revisionId, { left: index % 2 === 0, y: 38 + Math.floor(index / 2) * 130 }]));
  const content = value?.focus.content;
  const body = content && (content.kind === 'source' || content.kind === 'statement' ? content.text : content.kind === 'relationship' ? content.description : content.kind === 'experience' ? content.summary : content.purpose);
  return <section ref={region} tabIndex={-1} className="memory-neighborhood" aria-label="Memory connections" aria-busy={!value && !error}>
    <header className="memory-toolbar">
      <span className="memory-focus-label">{value?.nodes.find(node => node.revisionId === value.focus.revisionId)?.label ?? 'Connections'}</span>
      <div>{trail.length > 0 && <IconButton icon="reply" label="Previous connections" onClick={() => { region.current?.focus({ preventScroll: true }); setFocus(trail.at(-1)!); setTrail(trail.slice(0, -1)); }} />}
        {focus.id !== rootId && <IconButton icon="document" label="Back to original source" onClick={() => { region.current?.focus({ preventScroll: true }); setTrail([]); setFocus({ id: rootId, revision: rootRevision, after: 0 }); }} />}</div>
    </header>
    {error && <InlineNotice tone="danger">{error}<IconButton icon="refresh" label="Retry connections" onClick={() => setRetry(value => value + 1)} /></InlineNotice>}
    {ready && !value && !error && <div className="memory-loading" role="status"><Icon name="connections" />Loading connections…</div>}
    {value && <motion.div key={`${value.focus.revisionId}:${focus.after}`} initial={reduced ? false : { opacity: 0, y: 7 }} animate={{ opacity: 1, y: 0 }} transition={reduced ? { duration: 0 } : panelSpring}>
      {neighbors.length > 0 ? <div className="memory-map">
        <svg className="memory-edges" viewBox="0 0 1000 340" preserveAspectRatio="none" aria-hidden="true">
          <defs><marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M1 1 7 4 1 7" /></marker></defs>
          {value.edges.map(edge => {
            const outgoing = edge.from === value.focus.revisionId, position = positions.get(outgoing ? edge.to : edge.from);
            if (!position) return null;
            const end = position.left ? 350 : 650, start = position.left ? 390 : 610;
            return <path key={edge.id} data-role={edge.role} d={`M${start} 170 C${(start + end) / 2} 170 ${(start + end) / 2} ${position.y} ${end} ${position.y}`}
              markerEnd={outgoing ? `url(#${arrow})` : undefined} markerStart={outgoing ? undefined : `url(#${arrow})`} />;
          })}
        </svg>
        <div className="memory-center"><Icon name={kinds[value.focus.kind].icon} /><span>{kinds[value.focus.kind].label}</span>
          {!value.focus.current && <small>Historical</small>}{value.focus.status === 'superseded' && <small>Superseded</small>}{value.focus.needsReview && <small>Review pending</small>}</div>
        {neighbors.map(node => {
          const position = positions.get(node.revisionId)!;
          const links = value.edges.filter(edge => edge.from === node.revisionId || edge.to === node.revisionId);
          const tags = [...new Set(links.map(edge => roles[edge.role])), ...(selectedRevisions.includes(node.revisionId) ? ['Selected for task'] : [])];
          return <button type="button" key={node.revisionId} className="memory-node" data-side={position.left ? 'left' : 'right'} data-review={node.needsReview}
            data-selected={selectedRevisions.includes(node.revisionId)}
            style={{ top: position.y - 32 }} title={node.label} onClick={() => navigate({ id: node.recordId, revision: node.revisionId, after: 0 })}>
            <Icon name={kinds[node.kind].icon} /><span className="memory-node-content"><span className="memory-node-label">{node.label}</span>
              <small>{tags.join(', ')}{!node.current ? ' / Historical' : node.needsReview ? ' / Review pending' : ''}</small></span>
          </button>;
        })}
      </div> : <p className="memory-empty">{value.edges.length ? 'No other records on this page.' : 'No connections yet.'}</p>}
      <div className="memory-page-controls"><span>Arrows follow references.</span>{value.nextCursor !== null &&
        <button type="button" className="memory-next" onClick={() => navigate({ ...focus, after: value.nextCursor! })}>More connections<Icon name="chevron" /></button>}</div>
      <Disclosure title="Selected record" key={value.focus.revisionId}>
        <p className="memory-record-text">{body}</p>
        <p className="memory-record-meta">Revision {value.focus.number}{!value.focus.current ? ' / Historical' : ''}{value.focus.status === 'superseded' ? ' / Superseded' : ''}</p>
        {content?.kind === 'group' && <p className="memory-record-meta">{content.abilityEvidence === 'observed' ? 'Linked experience available' : 'Ability not assessed'}</p>}
        {content?.kind === 'experience' && <p className="memory-record-meta">Attribution {content.attribution}</p>}
        {content && 'scope' in content && content.scope.description && <p className="memory-record-meta">{content.scope.description}</p>}
        {value.focus.needsReview && <p className="memory-record-meta">Evidence changed. Review pending.</p>}
      </Disclosure>
    </motion.div>}
  </section>;
}
