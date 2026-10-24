import { useEffect, useState } from 'react';
import type { KnowledgeHistory as History, KnowledgeRevision } from '../../../../packages/protocol/src/knowledge.ts';
import { InlineNotice, TextButton } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import './knowledge-history.css';

export function RevisionContent({ record }: { record: KnowledgeRevision }) {
  const [assetError, setAssetError] = useState<string>();
  const value = record.content;
  const text = value.kind === 'source' || value.kind === 'statement' ? value.text : value.kind === 'relationship' ? value.description : value.kind === 'experience' ? value.summary : value.purpose;
  return <div className="revision-content">
    <p className="revision-text">{text}</p>
    <dl className="revision-details">
      <div><dt>Origin</dt><dd>{record.origin === 'inference' ? 'Ada interpretation' : record.origin === 'owner' ? 'You' : record.origin === 'import' ? 'Imported source' : 'Observation'}</dd></div>
      {value.kind === 'source' && value.author && <div><dt>Author</dt><dd>{value.author}</dd></div>}
      {value.kind === 'source' && value.occurredAt && <div><dt>Source date</dt><dd>{new Date(value.occurredAt).toLocaleString()}</dd></div>}
      {record.validFrom && <div><dt>Applies from</dt><dd>{new Date(record.validFrom).toLocaleString()}</dd></div>}
      {record.validUntil && <div><dt>Applies until</dt><dd>{new Date(record.validUntil).toLocaleString()}</dd></div>}
      {value.kind === 'statement' && <div><dt>Confidence</dt><dd>{value.uncertainty}</dd></div>}
      {value.kind === 'relationship' && <div><dt>Evidence state</dt><dd>{value.state}</dd></div>}
      {value.kind === 'group' && <div><dt>Ability evidence</dt><dd>{value.abilityEvidence==='observed'?'Linked experience available':'Unassessed'}</dd></div>}
      {'scope' in value && <div><dt>Scope</dt><dd>{value.scope.description || value.scope.mode}{value.scope.basis === 'inferred' ? ' / Inferred' : ''}</dd></div>}
      {value.kind === 'asset' && <div><dt>File</dt><dd>{value.mediaType} / {value.bytes.toLocaleString()} bytes</dd></div>}
    </dl>
    {value.kind === 'asset' && <TextButton onClick={() => { setAssetError(undefined); void window.ada.revealKnowledgeAsset(record.recordId, record.revisionId).catch(() => setAssetError('Could not find the stored file.')); }}>Show in Explorer</TextButton>}
    {assetError && <InlineNotice tone="danger">{assetError}</InlineNotice>}
    {record.needsReview && <p className="revision-note">Evidence changed. Review pending.</p>}
    {record.links.some(link => link.span) && <Disclosure title="Source evidence">
      {record.links.filter(link => link.span).map((link, index) => <blockquote key={index}>{link.span!.quote}</blockquote>)}
    </Disclosure>}
  </div>;
}

export function KnowledgeHistory({ recordId, sequence, ready = true, connectionEpoch = 0 }: { recordId: string; sequence: number; ready?: boolean; connectionEpoch?: number }) {
  const [page, setPage] = useState(0), [previous, setPrevious] = useState<number[]>([]);
  const [value, setValue] = useState<History>(), [error, setError] = useState<string>(), [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true; setError(undefined); if (!ready) return;
    void window.ada.knowledgeHistory(recordId, page).then(result => { if (alive) setValue(result); }, () => { if (alive) { setValue(undefined); setError('Could not load revision history.'); } });
    return () => { alive = false; };
  }, [recordId, page, sequence, retry, ready, connectionEpoch]);
  return <div className="revision-history" role="group" aria-label="Revision history">
    {error && <InlineNotice tone="danger">{error}<TextButton onClick={() => setRetry(value => value + 1)}>Retry</TextButton></InlineNotice>}
    {ready && !value && !error && <p className="revision-note" role="status">Loading history…</p>}
    {value && !value.revisions.length && <p className="revision-note">No accessible revisions.</p>}
    {value?.revisions.map(record => <Disclosure key={record.revisionId} title={<span className="revision-heading">
      <span>Revision {record.number}{record.current ? ' / Current' : ''}{record.status === 'superseded' ? ' / Superseded' : ''}</span>
      <time dateTime={record.recordedAt}>{new Date(record.recordedAt).toLocaleString()}</time>
    </span>}><RevisionContent record={record} /></Disclosure>)}
    {(previous.length > 0 || value?.nextCursor != null) && <nav className="revision-pagination" aria-label="Revision pages">
      <TextButton disabled={!previous.length} onClick={() => { setPage(previous.at(-1)!); setPrevious(previous.slice(0, -1)); }}>Newer</TextButton>
      <TextButton disabled={value?.nextCursor == null} onClick={() => { setPrevious([...previous, page]); setPage(value!.nextCursor!); }}>Older</TextButton>
    </nav>}
  </div>;
}
