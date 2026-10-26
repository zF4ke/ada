import { SearchInput } from './design-system/search-input.tsx';
import { useEffect, useState } from 'react';
import { type KnowledgeSummary } from '../../../../packages/protocol/src/knowledge.ts';
import { ViewTitle, EmptyState, Icon, IconButton, InlineNotice, Spinner, TextButton, type IconName } from './design-system/components.tsx';
import { SelectField } from './design-system/select.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';
import { Imports } from './imports.tsx';
import { Panel } from './design-system/panel.tsx';
import { MemoryInspection } from './memory-inspection.tsx';
import { MemoryReviews } from './memory-reviews.tsx';
import { KnowledgeExplorer } from './knowledge-explorer.tsx';
import './memory.css';
import { useReaderNavigation } from './use-reader-navigation.ts';

const kinds = [
  { value: 'all', label: 'All memory' }, { value: 'source', label: 'Sources' }, { value: 'statement', label: 'Interpretations' },
  { value: 'relationship', label: 'Relationships' }, { value: 'experience', label: 'Experiences' }, { value: 'group', label: 'Groups' }, { value: 'asset', label: 'Assets' },
];
const icons: Record<string, IconName> = { source: 'document', statement: 'conversation', relationship: 'connections', experience: 'history', group: 'group', asset: 'document' };
export function Memory({ sequence, ready = true, connectionEpoch = 0 }: { sequence: number; ready?: boolean; connectionEpoch?: number }) {
  const [query, setQuery] = useState(''), [kind, setKind] = useState('all'), [page, setPage] = useState(0), [previous, setPrevious] = useState<number[]>([]);
  const [view, setView] = useState<'browse' | 'imports' | 'connections' | 'review'>('browse');
  const [value, setValue] = useState<{ records: KnowledgeSummary[]; nextCursor: number | null }>(), [error, setError] = useState<string>();
  const reader = useReaderNavigation<KnowledgeSummary>(record => `memory:${record.recordId}`), selected = reader.value;
  const setSelected = (record?: KnowledgeSummary) => record ? reader.open(record) : reader.close();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => { reader.close(); setValue(undefined); setPage(0); setPrevious([]); }, [connectionEpoch]);
  useEffect(() => {
    let current = true;
    setError(undefined);
    if (!ready || view !== 'browse') return;
    const timer = setTimeout(() => { void window.ada.browseKnowledge(query, kind === 'all' ? '' : kind, page).then(result => { if (current) setValue(result); })
      .catch(() => { if (current) { setValue(undefined); setError('Could not load memory.'); } }); }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [query, kind, page, refresh, ready, connectionEpoch, view]);
  function reset() { setPage(0); setPrevious([]); setSelected(undefined); }
  return <section className="memory-browser" aria-label="Memory" aria-busy={view === 'browse' && (!ready || !value && !error)}>
    <header className="view-heading"><ViewTitle icon="connections">Memory</ViewTitle><IconButton icon="refresh" label="Refresh memory" disabled={view !== 'browse' || Boolean(selected) || !ready} onClick={() => setRefresh(value => value + 1)} /></header>
    {!selected && <ViewTabs label="Memory views" value={view} onChange={value => { setView(value); setSelected(undefined); }} options={[
      { id: 'browse', label: 'Library', icon: 'group', panel: 'memory-library' }, { id: 'imports', label: 'Imports', icon: 'document', panel: 'memory-imports' },
      { id: 'connections', label: 'Connections', icon: 'connections', panel: 'memory-connections' }, { id: 'review', label: 'Review', icon: 'spark', panel: 'memory-review' },
    ]} />}
    <div id="memory-library" role="tabpanel" aria-label="Memory library" hidden={view !== 'browse'}>
    {!selected ? <>
    <p className="memory-view-description">All saved records, including original sources and interpretations.</p>
    <div className="memory-filters"><div className="memory-search"><span>Search text</span><SearchInput aria-label="Search text" value={query} maxLength={500} placeholder="Search memory…" onValueChange={value => { setQuery(value); reset(); }} /></div>
      <SelectField label="Show" icon="grid" value={kind} options={kinds.map(item => ({ ...item, icon: item.value === 'all' ? 'grid' as const : icons[item.value] }))} onChange={value => { setKind(value); reset(); }} /></div>
    {error && <InlineNotice tone="danger">{error}<TextButton onClick={() => setRefresh(value => value + 1)}>Retry</TextButton></InlineNotice>}
    {ready && !value && !error && <p className="memory-empty" role="status"><Spinner />Reading your memory…</p>}
    {value && !value.records.length && <EmptyState icon={query ? 'search' : 'document'} title={query || kind !== 'all' ? 'No matching memories' : 'Your memory starts here'} action={query || kind !== 'all' ? <TextButton onClick={() => { setQuery(''); setKind('all'); reset(); }}>Clear filters</TextButton> : <TextButton icon="conversation" onClick={() => void window.ada.navigate('conversation')}>Write a note</TextButton>}>{query || kind !== 'all' ? 'Try a different phrase or show another kind of memory.' : 'Write in the conversation, or ask Ada to import an existing file. Your retained sources and interpretations will appear here.'}</EmptyState>}
    <ul className="memory-results">{value?.records.map(record => <li key={record.recordId}>
      <button className="memory-result" data-reader-trigger={`memory:${record.recordId}`} onClick={() => setSelected(record)} title={record.label}>
        <Icon name={icons[record.kind]!} /><span><span className="memory-result-label">{record.label}</span><small>{kinds.find(item => item.value === record.kind)?.label}{record.status === 'superseded' ? ' / Superseded' : record.needsReview ? ' / Review pending' : ''}</small></span><Icon name="arrow" />
      </button>
    </li>)}</ul>
    {Boolean(previous.length || value?.nextCursor !== null && value) && <nav className="memory-pagination" aria-label="Memory pages">
      <TextButton disabled={!previous.length} onClick={() => { setPage(previous.at(-1)!); setPrevious(previous.slice(0, -1)); setSelected(undefined); }}>Previous</TextButton>
      <TextButton disabled={!value?.nextCursor} onClick={() => { setPrevious([...previous, page]); setPage(value!.nextCursor!); setSelected(undefined); }}>Next</TextButton>
    </nav>}
    </> : <Panel className="memory-record-page" key={selected.recordId}>
      <TextButton className="back-link" icon="arrow" autoFocus onClick={() => setSelected(undefined)}>Back to memory</TextButton>
      <h3>{selected.label}</h3><MemoryInspection id={selected.recordId} revision={selected.revisionId} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} />
    </Panel>}
    </div>
    <div id="memory-imports" role="tabpanel" aria-label="Imports" hidden={view !== 'imports'}><Imports ready={ready && view === 'imports'} connectionEpoch={connectionEpoch} /></div>
    <div id="memory-connections" role="tabpanel" aria-label="Memory connections" hidden={view !== 'connections'}><KnowledgeExplorer sequence={sequence} ready={ready && view === 'connections'} connectionEpoch={connectionEpoch} /></div>
    <div id="memory-review" role="tabpanel" aria-label="Memory review" hidden={view !== 'review'}><MemoryReviews ready={ready && view === 'review'} connectionEpoch={connectionEpoch} /></div>
  </section>;
}
