import { SearchInput } from './design-system/search-input.tsx';
import { useEffect, useState } from 'react';
import type { KnowledgeAbility, KnowledgeGraphPage, KnowledgeSummary } from '../../../../packages/protocol/src/knowledge.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { SelectField } from './design-system/select.tsx';
import { KnowledgeNeighborhoodView } from './knowledge-neighborhood.tsx';
import './knowledge-explorer.css';

const kinds = [{ value: 'all', label: 'All connections', icon: 'connections' as const }, { value: 'group', label: 'Candidate abilities', icon: 'group' as const },
  { value: 'experience', label: 'Experiences', icon: 'history' as const }, { value: 'relationship', label: 'Relationships', icon: 'connections' as const }];
const roleNames: Record<string, string> = { member: 'Member', supports: 'Supporting evidence', challenges: 'Challenging evidence', feedback: 'Feedback',
  derived_from: 'Original evidence', outcome: 'Outcome', participant: 'Participant', choice: 'Choice', qualifies: 'Qualification', supersedes: 'Superseded interpretation', related: 'Related' };

export function KnowledgeExplorer({ sequence, ready = true, connectionEpoch = 0 }: { sequence: number; ready?: boolean; connectionEpoch?: number }) {
  const [query, setQuery] = useState(''), [kind, setKind] = useState('all'), [after, setAfter] = useState(0), [previous, setPrevious] = useState<number[]>([]);
  const [value, setValue] = useState<KnowledgeGraphPage>(), [error, setError] = useState<string>(), [selected, setSelected] = useState<KnowledgeSummary>();
  useEffect(() => {
    let current = true; setError(undefined); if (!ready) return;
    const timer = setTimeout(() => { void window.ada.knowledgeGraphSearch(query, kind === 'all' ? '' : kind, after).then(page => { if (current) setValue(page); },
      () => { if (current) { setValue(undefined); setError('Could not search these connections.'); } }); }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [query, kind, after, sequence, ready, connectionEpoch]);
  function reset() { setAfter(0); setPrevious([]); setSelected(undefined); }
  return <section className="knowledge-explorer" aria-label="Connected memory" aria-busy={!ready || !value && !error}>
    <p className="memory-view-description">Open a relationship, group or experience to follow its evidence links.</p>
    <div className="memory-filters"><div className="memory-search"><span>Search connections</span><SearchInput aria-label="Search connections" value={query} maxLength={500} placeholder="Find connected knowledge…"
      onValueChange={value => { setQuery(value); reset(); }} /></div>
      <SelectField label="Show" value={kind} options={kinds} onChange={value => { setKind(value); reset(); }} /></div>
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {ready && !value && !error && <p role="status">Loading connections…</p>}
    {value && !value.records.length && <p className="memory-empty">{query ? 'No matching connections.' : 'No connected records yet.'}</p>}
    <ul className="knowledge-explorer-results">{value?.records.map(record => <li key={record.recordId}>
      <button type="button" className="memory-result" aria-expanded={selected?.recordId === record.recordId} onClick={() => setSelected(selected?.recordId === record.recordId ? undefined : record)}>
        <Icon name={record.kind === 'group' ? 'group' : record.kind === 'experience' ? 'history' : 'connections'} /><span><span className="memory-result-label">{record.label}</span>
          <small>{record.kind === 'group' ? 'Candidate ability' : record.kind}{record.needsReview ? ' / Evidence changed' : ''}</small></span><Icon name="chevron" /></button>
      {selected?.recordId === record.recordId && <ExplorerDetail record={record} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} onInspect={setSelected} />}
    </li>)}</ul>
    {selected && !value?.records.some(record => record.recordId === selected.recordId) && <div className="knowledge-explorer-selected">
      <TextButton icon="reply" onClick={() => setSelected(undefined)}>Back to results</TextButton><ExplorerDetail record={selected} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} onInspect={setSelected} /></div>}
    {Boolean(previous.length || value?.nextCursor) && <nav className="memory-pagination" aria-label="Connection pages">
      <TextButton disabled={!previous.length} onClick={() => { setAfter(previous.at(-1)!); setPrevious(previous.slice(0, -1)); setSelected(undefined); }}>Previous</TextButton>
      <TextButton disabled={!value?.nextCursor} onClick={() => { setPrevious([...previous, after]); setAfter(value!.nextCursor!); setSelected(undefined); }}>Next</TextButton>
    </nav>}
  </section>;
}
function ExplorerDetail({ record, sequence, ready, connectionEpoch, onInspect }: { record: KnowledgeSummary; sequence: number; ready: boolean; connectionEpoch: number; onInspect(record: KnowledgeSummary): void }) {
  return <div className="knowledge-explorer-detail">{record.kind === 'group' && <AbilityEvidence key={record.recordId} id={record.recordId} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} onInspect={onInspect} />}
    <KnowledgeNeighborhoodView key={record.revisionId} rootId={record.recordId} rootRevision={record.revisionId} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} /></div>;
}
function AbilityEvidence({ id, sequence, ready, connectionEpoch, onInspect }: { id: string; sequence: number; ready: boolean; connectionEpoch: number; onInspect(record: KnowledgeSummary): void }) {
  const [after, setAfter] = useState(0), [previous, setPrevious] = useState<number[]>([]), [value, setValue] = useState<KnowledgeAbility>(), [error, setError] = useState<string>();
  useEffect(() => { let current = true; setError(undefined); if (!ready) return;
    void window.ada.knowledgeAbility(id, after).then(next => { if (current) setValue(next); }, () => { if (current) { setValue(undefined); setError('Could not load ability evidence.'); } });
    return () => { current = false; };
  }, [id, after, sequence, ready, connectionEpoch]);
  return <section className="ability-evidence" aria-label="Ability evidence">
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {ready && !value && !error && <p role="status">Loading evidence…</p>}
    {value && <><h3>{value.group.content.kind === 'group' && value.group.content.name}</h3><p>{value.group.content.kind === 'group' && value.group.content.purpose}</p>
      <ul>{value.evidence.map(item => <li key={`${item.role}:${item.record.revisionId}`}>
        <button type="button" className="ability-evidence-link" onClick={() => onInspect(item.record)}><Icon name={item.role === 'challenges' ? 'alert' : item.record.kind === 'experience' ? 'history' : 'document'} />
          <span><span>{item.record.label}</span><small>{roleNames[item.role] ?? item.role}{item.attribution ? ` / Attribution ${item.attribution}` : ''}</small></span><Icon name="arrow" /></button>
        {item.outcome && <p className="ability-outcome">Recorded task {item.outcome.status}. {item.outcome.summary}</p>}
      </li>)}</ul>
      {Boolean(previous.length || value.nextCursor) && <nav className="memory-pagination" aria-label="Ability evidence pages">
        <TextButton disabled={!previous.length} onClick={() => { setAfter(previous.at(-1)!); setPrevious(previous.slice(0, -1)); }}>Previous evidence</TextButton>
        <TextButton disabled={!value.nextCursor} onClick={() => { setPrevious([...previous, after]); setAfter(value.nextCursor!); }}>More evidence</TextButton></nav>}
      {value.overlappingGroups.length > 0 && <div className="ability-overlaps"><h4>Shared knowledge</h4>{value.overlappingGroups.map(group => <TextButton key={group.recordId} icon="group" onClick={() => onInspect(group)}>{group.label}</TextButton>)}</div>}
      <p className="ability-qualification">{value.qualification}</p></>}
  </section>;
}
