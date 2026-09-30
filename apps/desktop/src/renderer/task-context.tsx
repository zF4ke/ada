import { useEffect, useState } from 'react';
import type { KnowledgeActivation } from '../../../../packages/protocol/src/activation.ts';
import { knowledgeLabel } from '../../../../packages/protocol/src/knowledge.ts';
import { Disclosure } from './design-system/disclosure.tsx';
import { InlineNotice } from './design-system/components.tsx';
import { KnowledgeNeighborhoodView } from './knowledge-neighborhood.tsx';

export function TaskContext({ taskId, revision }: { taskId: string; revision: number }) {
  const [value, setValue] = useState<KnowledgeActivation | null>(), [error, setError] = useState<string>();
  const [shownExclusions, setShownExclusions] = useState(5);
  useEffect(() => {
    let current = true;
    setValue(undefined); setShownExclusions(5);
    void window.ada.taskContext(taskId).then(next => { if (current) { setValue(next); setError(undefined); } })
      .catch(() => { if (current) setError('Could not load selected evidence.'); });
    return () => { current = false; };
  }, [taskId, revision]);
  return <div className="task-context">
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {value === undefined && !error && <p role="status">Loading evidence…</p>}
    {value === null && <p>No evidence selected yet.</p>}
    {value && <>
      {!value.ready && <p>Some evidence needs review.</p>}
      {!value.records.length && <p>No memory records selected.</p>}
      {value.records.map(record => <Disclosure key={record.revisionId} title={knowledgeLabel(record.content)}>
        <p>{value.decision.selections.find(item => item.recordId === record.recordId)?.purpose}</p>
        <KnowledgeNeighborhoodView rootId={record.recordId} rootRevision={record.revisionId} sequence={revision} selectedRevisions={value.records.map(record => record.revisionId)} />
      </Disclosure>)}
      {value.decision.gaps.length > 0 && <Disclosure title="Missing information"><ul>{value.decision.gaps.map((gap, index) => <li key={index}>{gap}</li>)}</ul></Disclosure>}
      {value.decision.exclusions.length > 0 && <Disclosure title={<span>Excluded evidence <small>{value.decision.exclusions.length}</small></span>}>
        <p>Reasons for leaving evidence out of this task's current context.</p>
        <ul>{value.decision.exclusions.slice(0, shownExclusions).map(item => <li key={item.recordId}>{item.reason}</li>)}</ul>
        {shownExclusions < value.decision.exclusions.length && <button type="button" className="task-context-more" onClick={() => setShownExclusions(count => count + 20)}>
          Show more reasons
        </button>}
      </Disclosure>}
    </>}
  </div>;
}
