import { useEffect, useState } from 'react';
import type { KnowledgeProcessing as Processing } from '../../../../packages/protocol/src/knowledge.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { TaskThread } from './task-thread.tsx';

const inputLabels: Record<string, string> = { pending: 'Pending', interpreting: 'Interpreting', handled: 'Processed', needs_input: 'Needs your input', failed: 'Failed' };
export function KnowledgeProcessing({ recordId, ready = true, connectionEpoch = 0 }: { recordId: string; ready?: boolean; connectionEpoch?: number }) {
  const [value, setValue] = useState<Processing>(), [error, setError] = useState<string>();
  const [selected,setSelected]=useState<NonNullable<Processing['usage']>['recent'][number]>();
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout>;
    setValue(undefined); setSelected(undefined); setError(undefined); if (!ready) return;
    const read = async () => {
      try { const result = await window.ada.knowledgeProcessing(recordId); if (alive) { setValue(result); setError(undefined); } }
      catch { if (alive) { setValue(undefined); setError('Could not load processing status.'); } }
      finally { if (alive) timer = setTimeout(() => void read(), 3000); }
    };
    void read(); return () => { alive = false; clearTimeout(timer); };
  }, [recordId, ready, connectionEpoch]);
  const errors = value ? [...new Set([value.input?.error, ...value.reviews.map(item => item.error), ...value.search.errors].filter((item): item is string => Boolean(item)))] : [];
  return <div className="revision-content">
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {ready && !value && !error && <p className="revision-note" role="status">Loading status…</p>}
    {value && <dl className="revision-details">
      {value.input && <div><dt>Message</dt><dd>{inputLabels[value.input.status] ?? value.input.status}</dd></div>}
      <div><dt>Review</dt><dd>{value.reviews.some(item => item.state === 'failed') ? 'Failed' : value.reviews.some(item => item.reason === 'evidence-changed') ? 'Evidence changed' : value.reviews.length ? 'Interpretation pending' : 'No pending review'}</dd></div>
      <div><dt>Text search</dt><dd>{value.search.lexical ? 'Indexed' : 'Pending'}</dd></div>
      <div><dt>Meaning search</dt><dd>{!value.search.generation ? 'Not configured' : value.search.errors.length ? 'Indexing failed' : !value.search.projected ? 'Pending' : value.search.segments === 0 ? 'No searchable text' : `${value.search.indexed.toLocaleString()} of ${value.search.segments.toLocaleString()} sections indexed`}</dd></div>
    </dl>}
    {value?.usage && <section className="memory-use-detail" aria-label="Selected task context">
      <h3>Selected as task context</h3>
      <p>{value.usage.ownerTasks.toLocaleString()} of your tasks and {value.usage.reviewTasks.toLocaleString()} dreaming reviews selected this record, across its revisions.</p>
      {!value.usage.recent.length && <p className="revision-note">No recorded selection by your tasks yet. Reading a record or seeing it in search is not counted as a selection.</p>}
      <ul>{value.usage.recent.map(item=><li key={item.taskId}>
        <TextButton className="memory-use-link" title={item.goal} onClick={()=>setSelected(item)}><span>{item.goal}</span><Icon name="arrow" /></TextButton>
        <p>{item.purpose}</p><time className="revision-note" dateTime={item.selectedAt}>{new Date(item.selectedAt).toLocaleString()}</time>
      </li>)}</ul>
      <p className="revision-note">These are recorded selection reasons, not proof of a better answer. Each task appears once; the five latest selections are shown.</p>
    </section>}
    {selected&&<TaskThread task={{id:selected.taskId,goal:selected.goal,waitReason:null,continuation:null}} onClose={()=>setSelected(undefined)} />}
    {errors.map(message => <InlineNotice key={message} tone="danger">{message}</InlineNotice>)}
  </div>;
}
