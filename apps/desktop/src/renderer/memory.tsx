import { SearchInput } from './design-system/search-input.tsx';
import { useEffect, useState } from 'react';
import { type KnowledgeSummary } from '../../../../packages/protocol/src/knowledge.ts';
import { Icon, IconButton, InlineNotice, TextButton, type IconName } from './design-system/components.tsx';
import { SelectField } from './design-system/select.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import { Imports } from './imports.tsx';
import { AnimatePresence } from 'motion/react';
import { Panel } from './design-system/panel.tsx';
import { MemoryInspection } from './memory-inspection.tsx';
import { MemoryReviews } from './memory-reviews.tsx';
import { KnowledgeExplorer } from './knowledge-explorer.tsx';
import './memory.css';

const kinds = [
  { value: 'all', label: 'All memory' }, { value: 'source', label: 'Sources' }, { value: 'statement', label: 'Interpretations' },
  { value: 'relationship', label: 'Relationships' }, { value: 'experience', label: 'Experiences' }, { value: 'group', label: 'Groups' }, { value: 'asset', label: 'Assets' },
];
const icons: Record<string, IconName> = { source: 'document', statement: 'conversation', relationship: 'connections', experience: 'history', group: 'group', asset: 'document' };
export function Memory({ sequence, ready = true, connectionEpoch = 0 }: { sequence: number; ready?: boolean; connectionEpoch?: number }) {
  const [query, setQuery] = useState(''), [kind, setKind] = useState('all'), [page, setPage] = useState(0), [previous, setPrevious] = useState<number[]>([]);
  const [value, setValue] = useState<{ records: KnowledgeSummary[]; nextCursor: number | null }>(), [error, setError] = useState<string>();
  const [selected, setSelected] = useState<string>(), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    setError(undefined);
    if (!ready) return;
    const timer = setTimeout(() => { void window.ada.browseKnowledge(query, kind === 'all' ? '' : kind, page).then(result => { if (current) setValue(result); })
      .catch(() => { if (current) { setValue(undefined); setError('Could not load memory.'); } }); }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [query, kind, page, refresh, ready, connectionEpoch]);
  function reset() { setPage(0); setPrevious([]); setSelected(undefined); }
  return <section className="memory-browser" aria-label="Memory" aria-busy={!ready || !value && !error}>
    <header><h2>Memory</h2><IconButton icon="refresh" label="Refresh memory" onClick={() => setRefresh(value => value + 1)} /></header>
    <div className="memory-filters"><div className="memory-search"><span>Search text</span><SearchInput aria-label="Search text" value={query} maxLength={500} placeholder="Search memory…" onValueChange={value => { setQuery(value); reset(); }} /></div>
      <SelectField label="Show" icon="grid" value={kind} options={kinds.map(item => ({ ...item, icon: item.value === 'all' ? 'grid' as const : icons[item.value] }))} onChange={value => { setKind(value); reset(); }} /></div>
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {ready && !value && !error && <p className="memory-empty" role="status">Loading memory…</p>}
    {value && !value.records.length && <p className="memory-empty">{query || kind !== 'all' ? 'No matching records.' : 'No memory yet.'}</p>}
    <ul className="memory-results">{value?.records.map(record => <li key={record.recordId}>
      <button className="memory-result" aria-expanded={selected === record.recordId} onClick={() => setSelected(selected === record.recordId ? undefined : record.recordId)}>
        <Icon name={icons[record.kind]!} /><span><span className="memory-result-label">{record.label}</span><small>{kinds.find(item => item.value === record.kind)?.label}{record.status === 'superseded' ? ' / Superseded' : record.needsReview ? ' / Review pending' : ''}</small></span><Icon name="chevron" />
      </button>
      <AnimatePresence>{selected === record.recordId && <Panel key={record.recordId} className="memory-record-details">
        <MemoryInspection id={record.recordId} revision={record.revisionId} sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} />
      </Panel>}</AnimatePresence>
    </li>)}</ul>
    {Boolean(previous.length || value?.nextCursor !== null && value) && <nav className="memory-pagination" aria-label="Memory pages">
      <TextButton disabled={!previous.length} onClick={() => { setPage(previous.at(-1)!); setPrevious(previous.slice(0, -1)); setSelected(undefined); }}>Previous</TextButton>
      <TextButton disabled={!value?.nextCursor} onClick={() => { setPrevious([...previous, page]); setPage(value!.nextCursor!); setSelected(undefined); }}>Next</TextButton>
    </nav>}
    <Disclosure title="Imports"><Imports ready={ready} connectionEpoch={connectionEpoch} /></Disclosure>
    <Disclosure title={<><Icon name="connections" />Explore connections</>}><KnowledgeExplorer sequence={sequence} ready={ready} connectionEpoch={connectionEpoch} /></Disclosure>
    <Disclosure title={<><Icon name="connections" />Memory review</>}><MemoryReviews ready={ready} connectionEpoch={connectionEpoch} /></Disclosure>
  </section>;
}
