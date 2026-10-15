import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Task } from '../../../../packages/protocol/src/work.ts';
import { Dialog } from './design-system/dialog.tsx';
import { InlineNotice, TextButton } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import './task-thread.css';
import { TaskThreadEvidence } from './task-thread-evidence.tsx';
import { useTaskThread } from './use-task-thread.ts';
import { Markdown } from './markdown.tsx';

const taskThreadReaderPolicy = { followDistance: 48 } as const;

export function TaskThread({ task, onClose }: { task: Task; onClose(): void }) {
  const [resizeError, setResizeError] = useState<string>(), [expanded, setExpanded] = useState(false);
  const reader = useRef<HTMLDivElement>(null), follow = useRef(true), anchor = useRef<{ id: string; top: number } | undefined>(undefined);
  const { items, older, gaps, error, loading, earlier, retry } = useTaskThread(task.id, () => {
    const bounds = reader.current?.getBoundingClientRect();
    const visible = bounds && [...reader.current!.querySelectorAll<HTMLLIElement>('li[data-attempt]')].find(item => item.getBoundingClientRect().bottom > bounds.top);
    if (visible) anchor.current = { id: visible.dataset.attempt!, top: visible.getBoundingClientRect().top };
    follow.current = false;
  });
  useEffect(() => {
    return () => { void window.ada.expandTaskThread(false, window.matchMedia('(prefers-reduced-motion: reduce)').matches); };
  }, [task.id]);
  useLayoutEffect(() => {
    const element = reader.current;
    if (!element) return;
    if (anchor.current) {
      const previous = anchor.current, item = [...element.querySelectorAll<HTMLLIElement>('li[data-attempt]')].find(item => item.dataset.attempt === previous.id);
      if (item) element.scrollTop += item.getBoundingClientRect().top - previous.top;
      anchor.current = undefined;
    }
    else if (follow.current) element.scrollTop = element.scrollHeight;
  }, [items]);
  async function resize() {
    try { await window.ada.expandTaskThread(!expanded, window.matchMedia('(prefers-reduced-motion: reduce)').matches); setExpanded(!expanded); }
    catch { setResizeError('Could not resize the task reader.'); }
  }
  const result = task.continuation as { result?: { summary?: string; files?: { path: string }[] } } | null;
  return <Dialog title="Task thread" onClose={onClose}>
    <section className="task-thread" data-expanded={expanded}>
      <div className="task-thread-toolbar"><TextButton icon={expanded ? 'minimize' : 'window'} onClick={() => void resize()}>{expanded ? 'Compact view' : 'Expand window'}</TextButton>
        <TextButton icon="arrow" onClick={() => { follow.current = true; reader.current?.scrollTo({ top: reader.current.scrollHeight }); }}>Latest</TextButton></div>
      {(error || resizeError) && <InlineNotice tone="danger">{error ?? resizeError}{error && <TextButton disabled={loading} onClick={() => void retry()}>Retry</TextButton>}</InlineNotice>}
      <div className="task-thread-reader" ref={reader} onScroll={event => { const el = event.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < taskThreadReaderPolicy.followDistance; }} tabIndex={0} aria-label="Task activity">
        <p className="task-thread-goal">{task.goal}</p>
        {older !== null && <TextButton icon="history" disabled={loading} onClick={() => void earlier()}>Load earlier activity</TextButton>}
        {loading && !items.length && <p role="status">Loading activity...</p>}
        {!loading && !items.length && <p>No recorded activity yet.</p>}
        <ol>{items.map(item => <li key={item.id} data-attempt={item.id} data-outcome={item.outcome}>
          {gaps.filter(gap => gap.before === item.cursor).map(gap => <TextButton key={gap.before} icon="history" disabled={loading} onClick={() => void earlier(gap)}>Load missing activity</TextButton>)}
          <div className="task-thread-meta"><strong>{item.name === 'model' ? 'Ada' : item.name.replaceAll('_', ' ')}</strong>{(item.name !== 'model' || item.outcome !== 'succeeded') && <span>{item.outcome === 'pending' ? 'Working' : item.outcome === 'succeeded' ? 'Done' : item.outcome}</span>}<time dateTime={item.at}>{new Date(item.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></div>
          {item.text && <Markdown text={item.text} />}
          {item.thinking && <Disclosure title="Thinking"><pre>{item.thinking}</pre></Disclosure>}
          {item.proposals?.length > 0 && <>
            <p className="task-thread-proposals">Requested {item.proposals.map(name => name.replaceAll('_', ' ')).join(', ')}.</p>
            <Disclosure title="Tool calls"><TaskThreadEvidence taskId={task.id} attemptId={item.id} /></Disclosure>
          </>}
          {item.name !== 'model' && <Disclosure title="Tool details"><TaskThreadEvidence taskId={task.id} attemptId={item.id} /></Disclosure>}
          {item.name === 'model' && item.truncated && <Disclosure title="Read full text"><TaskThreadEvidence taskId={task.id} attemptId={item.id} /></Disclosure>}
          {item.retryAt && <p>Retry scheduled for {new Date(item.retryAt).toLocaleTimeString()}.</p>}
        </li>)}</ol>
        {task.waitReason && <p className="task-thread-wait">{task.waitReason}</p>}
        {result?.result?.summary && <div className="task-thread-summary"><Markdown text={result.result.summary} files={result.result.files?.map(file => ({ taskId: task.id, path: file.path }))} /></div>}
      </div>
    </section>
  </Dialog>;
}
