import { useEffect, useRef, useState } from 'react';
import type { MemoryReviews as Reviews } from '../../../../packages/protocol/src/memory-reviews.ts';
import { ScrollLoader } from './scroll-loader.tsx';
import { Icon, IconButton, InlineNotice, TextButton } from './design-system/components.tsx';
import { TaskThread } from './task-thread.tsx';
import { MemoryReviewPolicySettings } from './memory-review-policy.tsx';
import { Markdown } from './markdown.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';

function ReviewRow({ job, refresh, finding }: { job: Reviews['jobs'][number]; refresh(): void; finding: boolean }) {
  const [error, setError] = useState<string>(), [opened, setOpened] = useState(false);
  const task = job.task;
  if (!task || task.goal === 'Deleted context') return null;
  const active = !['completed', 'failed', 'stopped'].includes(task.status);
  const result = (task.continuation as { result?: { summary?: string } } | null)?.result;
  return <li className="memory-review-row">
    {finding && result?.summary && <div className="memory-review-summary"><Markdown text={result.summary} /></div>}
    <div className="memory-review-actions"><button className="memory-review-link" onClick={() => setOpened(true)}>{finding ? 'View evidence and review' : task.goal.split('\n')[0]}<Icon name="arrow" /></button>{!finding && <span>{task.intent === 'pause' ? 'Paused' : task.status === 'completed' ? 'Complete' : task.status === 'running' ? 'Reviewing' : task.status === 'waiting' ? 'Needs attention' : task.status === 'failed' ? 'Call limit or failure' : task.status === 'stopped' ? 'Stopped' : 'Queued'}</span>}
      {active && <IconButton icon="stop" label="Stop this memory review" onClick={() => { void window.ada.controlTask(task.id, task.revision, 'stop').then(refresh).catch(() => setError('Could not stop this review.')); }} />}
      {(task.intent === 'pause' || task.status === 'failed' || task.status === 'waiting') && <TextButton icon="play" onClick={() => { void window.ada.controlTask(task.id, task.revision, 'resume').then(refresh).catch(() => setError('Could not resume this review.')); }}>Continue review</TextButton>}
    </div>
      {!finding && <p className="revision-note">{[...new Set(job.seeds.map(seed => ({ 'new-source': 'New memories', import: 'Imported material', feedback: 'Later feedback', outcome: 'Recorded outcome', 'changed-source': 'Changed source', revisit: 'Retained evidence' })[seed.reason]))].join(', ')}</p>}
      {task.waitReason && task.waitReason !== result?.summary && <InlineNotice tone="warning">{task.waitReason}</InlineNotice>}
      {!finding && job.budget && <p className="revision-note">{job.budget.used} of {job.budget.limit} model calls used.</p>}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {opened && <TaskThread task={task} onClose={() => setOpened(false)} />}
  </li>;
}
export function MemoryReviews({ ready = true, connectionEpoch = 0 }: { ready?: boolean; connectionEpoch?: number }) {
  const [value, setValue] = useState<Reviews>(), [error, setError] = useState<string>(), [loading, setLoading] = useState(false), [refresh, setRefresh] = useState(0);
  const [historyError, setHistoryError] = useState<string>();
  const [view, setView] = useState<'findings' | 'activity' | 'usage'>('findings');
  const loadingOlder = useRef(false), generation = useRef(0), cursors = useRef<number[]>([]);
  useEffect(() => { cursors.current = []; loadingOlder.current = false; setValue(undefined); setLoading(false); setHistoryError(undefined); }, [ready, connectionEpoch]);
  useEffect(() => {
    ++generation.current; loadingOlder.current = false; setLoading(false);
    let alive = true, timer: ReturnType<typeof setTimeout>;
    setError(undefined); if (!ready) return;
    const read = async () => {
      try {
        if (loadingOlder.current) return;
        const before = [...cursors.current], result = await window.ada.memoryReviews();
        const pages = await Promise.all(before.map(cursor => window.ada.memoryReviews(cursor)));
        if (alive && before.length === cursors.current.length) {
          setValue({ ...result, jobs: [...new Map([result, ...pages].flatMap(page => page.jobs).map(job => [job.id, job])).values()], nextCursor: pages.length ? pages.at(-1)!.nextCursor : result.nextCursor });
          setError(undefined);
        }
      }
      catch { if (alive) { setError('Could not load memory reviews.'); } }
      finally { if (alive) timer = setTimeout(() => void read(), 5000); }
    };
    void read(); return () => { alive = false; clearTimeout(timer); };
  }, [refresh, ready, connectionEpoch]);
  async function older() {
    if (!ready || !value?.nextCursor || loadingOlder.current) return;
    const epoch = generation.current; loadingOlder.current = true; setLoading(true); setHistoryError(undefined);
    try {
      const page = await window.ada.memoryReviews(value.nextCursor);
      if (epoch === generation.current) { cursors.current.push(value.nextCursor); setValue(previous => previous && ({ ...previous, jobs: [...new Map([...previous.jobs, ...page.jobs].map(job => [job.id, job])).values()], nextCursor: page.nextCursor })); }
    } catch { if (epoch === generation.current) setHistoryError('Could not load earlier reviews.'); }
    finally { if (epoch === generation.current) { loadingOlder.current = false; setLoading(false); } }
  }
  return <section className="memory-review-settings" aria-label="Memory review" aria-busy={!ready || !value && !error}>
    <header><h3>Background memory review</h3>
      {value && <TextButton icon={value.enabled ? 'pause' : 'play'} onClick={() => { void window.ada.configureMemoryReviews(!value.enabled).then(setValue).catch(() => setError('Could not change memory review settings.')); }}>{value.enabled ? 'Pause reviews' : 'Enable reviews'}</TextButton>}
    </header>
    <p className="revision-note memory-review-status">{value?.cadence?.state === 'blocked' ? 'A review needs attention. Continue or stop it below to unblock the queue.' : value?.cadence?.state === 'owner-active' ? 'Waiting for your conversation and tasks.' : value?.cadence?.state === 'reviewing' ? 'Reviewing evidence. Your next message takes priority.' : value?.enabled === false ? 'Automatic review is paused.' : 'Reviews changed evidence while you are idle and revisits retained evidence periodically.'}</p>
    <div className="memory-review-toolbar">{value?.policy && <MemoryReviewPolicySettings policy={value.policy} saved={setValue} />}{value?.cadence && <span>{value.cadence.pendingRecords} records queued</span>}</div>
    <ViewTabs<typeof view> label="Review details" value={view} options={[{ id: 'findings', label: 'Findings', icon: 'spark' }, { id: 'activity', label: 'Activity', icon: 'history' }, { id: 'usage', label: 'Memory use', icon: 'connections' }]} onChange={setView} />
    {view === 'usage' && value?.activity && <section className="memory-use-overview" aria-label="Memory in use">
      <h3>Memory in use</h3>
      <p>{value.activity.completedReviews.toLocaleString()} reviews completed, {value.activity.failedReviews.toLocaleString()} failed. {value.activity.insights.toLocaleString()} findings reported.</p>
      <table><caption>Stored records and tasks that selected them as context</caption><thead><tr><th scope="col">Kind</th><th scope="col">Stored</th><th scope="col">Your tasks</th><th scope="col">Reviews</th></tr></thead>
        <tbody>{value.activity.kinds.map(item=><tr key={item.kind}><th scope="row"><Icon name={item.kind==='group'?'group':'connections'} />{item.kind==='group'?'Groups':'Relationships'}</th><td>{item.records.toLocaleString()}</td><td>{item.ownerTasks.toLocaleString()}</td><td>{item.reviewTasks.toLocaleString()}</td></tr>)}</tbody></table>
      <p className="revision-note">Selection shows use as context, not whether it improved the answer. Open a record's Processing tab for selection reasons and task activity.</p>
    </section>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {ready && !value && !error && <p className="revision-note" role="status">Loading reviews…</p>}
    {view !== 'usage' && <><ul className="memory-review-list">{value?.jobs.filter(job => view === 'activity' || Boolean((job.task?.continuation as { result?: { summary?: string } } | null)?.result?.summary)).map(job => <ReviewRow key={job.id} job={job} finding={view === 'findings'} refresh={() => setRefresh(value => value + 1)} />)}</ul>
    {value && !value.jobs.some(job => view === 'activity' || Boolean((job.task?.continuation as { result?: { summary?: string } } | null)?.result?.summary)) && <p className="revision-note">{view === 'findings' ? 'No findings reported yet. Activity shows queued and ongoing reviews.' : 'No reviews yet.'}</p>}
    <ScrollLoader cursor={ready ? value?.nextCursor : null} busy={loading} error={historyError} load={older} label="Loading earlier reviews..." /></>}
  </section>;
}
