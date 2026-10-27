import { useEffect, useState } from 'react';
import type { KnowledgeActivation } from '../../../../packages/protocol/src/activation.ts';
import { knowledgeLabel } from '../../../../packages/protocol/src/knowledge.ts';
import { Icon, InlineNotice, LoadingStatus, TextButton } from './design-system/components.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';
import { KnowledgeNeighborhoodView } from './knowledge-neighborhood.tsx';
import { ScrollLoader } from './scroll-loader.tsx';

export function TaskContext({ taskId, revision }: { taskId: string; revision: number }) {
  const [value, setValue] = useState<KnowledgeActivation | null>(), [error, setError] = useState<string>(), [retry, setRetry] = useState(0);
  const [view, setView] = useState<'selected' | 'gaps' | 'excluded'>('selected'), [selected, setSelected] = useState<string>(), [limit, setLimit] = useState(20);
  useEffect(() => {
    let current = true;
    setValue(undefined); setError(undefined); setSelected(undefined); setLimit(20);
    void window.ada.taskContext(taskId).then(next => { if (current) setValue(next); })
      .catch(() => { if (current) setError('Could not load selected evidence.'); });
    return () => { current = false; };
  }, [taskId, revision, retry]);
  const record = value?.records.find(item => item.revisionId === selected);
  return <div className="task-context">
    {error && <InlineNotice tone="danger">{error}<TextButton onClick={() => setRetry(value => value + 1)}>Retry</TextButton></InlineNotice>}
    {value === undefined && !error && <LoadingStatus>Loading evidence…</LoadingStatus>}
    {value === null && <p>No evidence selected yet.</p>}
    {value && <>
      {!value.ready && <InlineNotice>Some evidence needs review.</InlineNotice>}
      {record ? <><TextButton className="back-link" icon="arrow" onClick={() => setSelected(undefined)}>Back to selected evidence</TextButton><KnowledgeNeighborhoodView rootId={record.recordId} rootRevision={record.revisionId} sequence={revision} selectedRevisions={value.records.map(record => record.revisionId)} /></>
        : <><ViewTabs<typeof view> label="Evidence views" value={view} options={[{ id: 'selected', label: 'Selected', count: value.records.length }, { id: 'gaps', label: 'Gaps', count: value.decision.gaps.length }, { id: 'excluded', label: 'Excluded', count: value.decision.exclusions.length }]} onChange={setView} />
          {view === 'selected' && <>{!value.records.length && <p>No memory records selected.</p>}<ul className="task-evidence-records">{value.records.map(record => <li key={record.revisionId}><button onClick={() => setSelected(record.revisionId)}><Icon name="document" /><span>{knowledgeLabel(record.content)}<small>{value.decision.selections.find(item => item.recordId === record.recordId)?.purpose}</small></span><Icon name="arrow" /></button></li>)}</ul></>}
          {view === 'gaps' && <>{!value.decision.gaps.length ? <p>No missing information recorded.</p> : <ul>{value.decision.gaps.map((gap, index) => <li key={index}>{gap}</li>)}</ul>}</>}
          {view === 'excluded' && <><p>Reasons for leaving evidence out of this task's current context.</p>{!value.decision.exclusions.length && <p>No exclusions recorded.</p>}<ul>{value.decision.exclusions.slice(0, limit).map(item => <li key={item.recordId}>{item.reason}</li>)}</ul><ScrollLoader cursor={limit < value.decision.exclusions.length ? limit : null} load={() => setLimit(value => value + 20)} label="Loading more reasons…" /></>}
        </>}
    </>}
  </div>;
}
