import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Task } from '../../../../packages/protocol/src/work.ts';
import { Dialog } from './design-system/dialog.tsx';
import { InlineNotice, TextButton } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import './task-thread.css';
import { TaskThreadEvidence } from './task-thread-evidence.tsx';
import { ScrollLoader } from './scroll-loader.tsx';
import { useTaskThread } from './use-task-thread.ts';
import { Markdown } from './markdown.tsx';
import { TaskToolRow } from './task-tool-row.tsx';
import { representedThreadCalls, pendingThreadCalls } from './task-tool-presentation.ts';
import { useWindowExpansion } from './window-expansion.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';
import { TaskContext } from './task-context.tsx';
import { TaskProgress } from './task-progress.tsx';

const taskThreadReaderPolicy = { followDistance: 48 } as const;

export function TaskThread({ task, onClose }: { task: Pick<Task, 'id' | 'goal' | 'waitReason' | 'continuation'> & Partial<Pick<Task, 'revision' | 'status'>>; onClose(): void }) {
  const [view, setView] = useState<'activity' | 'summary' | 'evidence'>('activity');
  const [resizeError, setResizeError] = useState<string>();
  const { expanded, change } = useWindowExpansion();
  const originallyExpanded = useRef(expanded);
  const reader = useRef<HTMLDivElement>(null), follow = useRef(true), anchor = useRef<{ id: string; top: number } | undefined>(undefined);
  const { items, older, gaps, error, loading, earlier, retry } = useTaskThread(task.id, () => {
    const bounds = reader.current?.getBoundingClientRect();
    const visible = bounds && [...reader.current!.querySelectorAll<HTMLLIElement>('li[data-attempt]')].find(item => item.getBoundingClientRect().height > 0 && item.getBoundingClientRect().bottom > bounds.top);
    if (visible) anchor.current = { id: visible.dataset.attempt!, top: visible.getBoundingClientRect().top };
    follow.current = false;
  });
  useEffect(() => {
    return () => { if (!originallyExpanded.current) void change(false).catch(() => undefined); };
  }, [task.id]);
  useLayoutEffect(() => {
    if (view !== 'activity') return;
    const element = reader.current;
    if (!element) return;
    if (anchor.current) {
      const previous = anchor.current, item = [...element.querySelectorAll<HTMLLIElement>('li[data-attempt]')].find(item => item.dataset.attempt === previous.id);
      if (item) element.scrollTop += item.getBoundingClientRect().top - previous.top;
      anchor.current = undefined;
    }
    else if (follow.current) element.scrollTop = element.scrollHeight;
  }, [items, view]);
  async function resize() {
    try { await change(!expanded); }
    catch { setResizeError('Could not resize the task reader.'); }
  }
  const result = task.continuation as { result?: { summary?: string; files?: { path: string }[] } } | null;
  const represented = useMemo(() => representedThreadCalls(items), [items]);
  return <Dialog title="Task thread" onClose={onClose}>
    <section className="task-thread" data-expanded={expanded}>
      <div className="task-thread-toolbar"><TextButton className="window-expand-toggle" icon="expand" aria-pressed={expanded} aria-label={expanded ? 'Compact window' : 'Expand window'} title={expanded ? 'Compact window' : 'Expand window'} onClick={() => void resize()}>{expanded ? 'Compact window' : 'Expand window'}</TextButton>
        <TextButton className="latest-down" icon="arrow" disabled={view !== 'activity'} onClick={() => { follow.current = true; reader.current?.scrollTo({ top: reader.current.scrollHeight }); }}>Latest</TextButton></div>
      <ViewTabs<typeof view> label="Task details" value={view} options={[{ id: 'activity', label: 'Activity', icon: 'conversation' }, { id: 'summary', label: 'Summary', icon: 'document' }, ...(task.revision !== undefined ? [{ id: 'evidence' as const, label: 'Evidence', icon: 'connections' as const }] : [])]} onChange={setView} />
      {(error || resizeError) && <InlineNotice tone="danger">{error ?? resizeError}{error && <TextButton disabled={loading} onClick={() => void retry()}>Retry</TextButton>}</InlineNotice>}
      <div className="task-thread-reader" ref={reader} hidden={view !== 'activity'} onScroll={event => { const el = event.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < taskThreadReaderPolicy.followDistance; }} tabIndex={0} aria-label="Task activity">
        <ScrollLoader cursor={older} busy={loading} error={error} load={() => earlier()} label="Loading earlier activity..." />
        {loading && !items.length && <p role="status">Loading activity...</p>}
        {!loading && !items.length && <p>No recorded activity yet.</p>}
        <ol>{items.map(item => <li key={item.id} data-attempt={item.id} data-outcome={item.outcome}>
          {gaps.filter(gap => gap.before === item.cursor).map(gap => <ScrollLoader key={gap.before} cursor={gap.before} busy={loading} error={error} load={() => earlier(gap)} label="Loading missing activity..." />)}
          {item.name === 'model' || item.name === 'report_task_progress' ? <>
            {(item.text || item.thinking || item.outcome === 'pending' || item.outcome === 'failed') && <div className="task-thread-narrative">
              <div className="task-thread-meta"><strong>Ada</strong>{item.outcome !== 'succeeded' && <span>{item.outcome === 'pending' ? 'Working' : item.outcome}</span>}<time dateTime={item.at}>{new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></div>
              {item.text && <Markdown text={item.text} />}
              {item.thinking && <Disclosure title="Thinking"><pre>{item.thinking}</pre></Disclosure>}
            </div>}
            {pendingThreadCalls(item, represented).map(call => <TaskToolRow key={call.id ?? call.index} taskId={task.id} attemptId={item.id} name={call.name} preview={call.preview} outcome="proposed" call={call.index} at={item.at} />)}
          </> : <TaskToolRow taskId={task.id} attemptId={item.id} name={item.name} preview={item.preview} outcome={item.outcome} at={item.at} />}
          {item.name === 'model' && item.truncated && <Disclosure title="Read full text"><TaskThreadEvidence taskId={task.id} attemptId={item.id} /></Disclosure>}
          {item.retryAt && <p>Retry scheduled for {new Date(item.retryAt).toLocaleTimeString()}.</p>}
        </li>)}</ol>
        {task.waitReason && <p className="task-thread-wait">{task.waitReason}</p>}
        {result?.result?.summary && <div className="task-thread-summary"><Markdown text={result.result.summary} files={result.result.files?.map(file => ({ taskId: task.id, path: file.path }))} /></div>}
      </div>
      {view === 'summary' && <div className="task-thread-reader" tabIndex={0} aria-label="Task summary"><h3>Requested work</h3><p className="task-thread-goal">{task.goal}</p><TaskProgress taskId={task.id} active={task.status === 'running' || task.status === 'recovering'} />{task.waitReason && <p className="task-thread-wait">{task.waitReason}</p>}{result?.result?.summary && <Markdown text={result.result.summary} files={result.result.files?.map(file => ({ taskId: task.id, path: file.path }))} />}{result?.result?.files?.length ? <ul className="task-files">{result.result.files.map(file => <li key={file.path}><TextButton icon="document" onClick={() => void window.ada.openArtifact(task.id, file.path).catch(() => setResizeError('This delivered file is unavailable or has changed.'))}>{file.path}</TextButton></li>)}</ul> : null}</div>}
      {view === 'evidence' && task.revision !== undefined && <div className="task-thread-reader" tabIndex={0} aria-label="Selected evidence"><TaskContext taskId={task.id} revision={task.revision} /></div>}
    </section>
  </Dialog>;
}
