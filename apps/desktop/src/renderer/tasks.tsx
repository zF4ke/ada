import { AnimatePresence } from 'motion/react';
import { DismissibleItem } from './design-system/dismissible-item.tsx';
import { taskQuestion } from '../../../../packages/protocol/src/questions.ts';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Task, TaskControl } from '../../../../packages/protocol/src/work.ts';
import type { LocalState } from '../../../../packages/protocol/src/index.ts';
import { Icon, IconButton, InlineNotice, TextButton } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import './tasks.css';
import { TaskContext } from './task-context.tsx';
import { TaskProgress } from './task-progress.tsx';
import { TaskThread } from './task-thread.tsx';
import { Markdown } from './markdown.tsx';

const TaskThreadSelection = createContext<{ id?: string; select(id?: string): void } | undefined>(undefined);

export function TaskThreadNavigation({ children }: { children: ReactNode }) {
  const [id, select] = useState<string>();
  return <TaskThreadSelection.Provider value={{ id, select }}>{children}</TaskThreadSelection.Provider>;
}

function status(task: Task) {
  if (task.status === 'recovering') return task.intent === 'stop' ? 'Stopping' : 'Checking earlier work';
  if (task.intent === 'pause') return 'Paused';
  return { ready: 'Ready', running: 'Working', waiting: 'Waiting', completed: 'Done', failed: 'Failed', stopped: 'Stopped' }[task.status];
}
function TaskRow({ task, controls, onTarget, onDismiss, onRestore, childrenByParent, depth = 0 }: { task: Task; controls: LocalState['controls']; onTarget(id: string): void; onDismiss(id: string): void; onRestore?(id: string): void; childrenByParent: Map<string, Task[]>; depth?: number }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const selection = useContext(TaskThreadSelection);
  const [localThreadOpen, setLocalThreadOpen] = useState(false);
  const threadOpen = selection ? selection.id === task.id : localThreadOpen;
  const setThreadOpen = (open: boolean) => selection ? selection.select(open ? task.id : undefined) : setLocalThreadOpen(open);
  useEffect(() => { if (task.status !== 'running' || !task.activeSince) return; const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, [task.status, task.activeSince]);
  const elapsed = Math.max(0, Math.floor(((task.activeMs ?? 0) + (task.status === 'running' && task.activeSince ? Math.max(0, now - Date.parse(task.activeSince)) : 0)) / 1000));
  const elapsedLabel = [Math.floor(elapsed / 3600), Math.floor(elapsed % 3600 / 60), elapsed % 60].map((part, index) => index === 0 ? String(part) : String(part).padStart(2, '0')).join(':');
  const pending = controls?.find(entry => entry.command.taskId === task.id && !entry.error);
  const rejected = controls?.find(entry => entry.command.taskId === task.id && entry.error);
  const complete = task.status === 'completed', ended = complete || task.status === 'failed';
  const children = childrenByParent.get(task.id) ?? [];
  const canContinue = task.intent !== 'run' || task.status === 'waiting' || task.status === 'failed';
  const result = (task.continuation as { result?: { summary?: string; files?: { path: string }[] } } | null)?.result;
  const direct = (task.continuation as { directToolkit?: unknown; result?: { value?: { error?: string } } } | null);
  const browserOwner = task.status === 'waiting' && Boolean((task.continuation as { browserOwner?: string } | null)?.browserOwner);
  async function control(kind: TaskControl['kind']) {
    setBusy(true); setError(undefined);
    try { await window.ada.controlTask(task.id, task.revision, kind); }
    catch { setError('Could not save that control. Try again.'); }
    finally { setBusy(false); }
  }
  return <DismissibleItem className="task-row" data-status={task.status} data-history={Boolean(onRestore)}>
    <Disclosure onOpenChange={setOpen} title={<><Icon name={complete ? 'check' : task.status === 'failed' ? 'alert' : task.intent === 'stop' ? 'stop' : 'clock'} />
        <span className="task-title">{task.goal.split('\n')[0]}</span>
        <span className="task-elapsed" title="Active working time">{elapsedLabel}</span><span className="task-status">{pending ? `${pending.command.kind === 'stop' ? 'Stop' : pending.command.kind === 'pause' ? 'Pause' : 'Continue'} pending` : status(task)}</span>
      </>}>
      <div className="task-detail">
        {open && <TaskProgress taskId={task.id} active={task.status === 'running' || task.status === 'recovering'} />}
        <TextButton icon="conversation" onClick={() => setThreadOpen(true)}>Open task thread</TextButton>
        {task.goal.includes('\n') && <p>{task.goal}</p>}
        {task.waitReason && <p className="task-wait">{task.waitReason}</p>}
        {taskQuestion(task) && <TextButton icon="reply" onClick={() => onTarget(task.id)}>Answer in chat</TextButton>}
        {browserOwner && <TextButton icon="window" onClick={() => { void window.ada.showTaskBrowser(task.id).catch(error => setError(error instanceof Error ? error.message : 'Could not open the browser.')); }}>Open browser</TextButton>}
        {Boolean(direct?.directToolkit) && direct?.result?.value?.error && <InlineNotice tone="danger">{direct.result.value.error}</InlineNotice>}
        {ended && result?.summary && <Markdown text={result.summary} files={result.files?.map(file => ({ taskId: task.id, path: file.path }))} />}
        {complete && result?.files?.length ? <ul className="task-files">{result.files.map(file => <li key={file.path}><TextButton icon="document" onClick={() => { void window.ada.openArtifact(task.id, file.path).catch(() => setError('This delivered file is unavailable or has changed.')); }}>{file.path}</TextButton></li>)}</ul> : null}
        {!direct?.directToolkit && <IconButton icon="reply" label="Discuss this task" onClick={() => onTarget(task.id)} />}
        {!direct?.directToolkit && <Disclosure title="Selected evidence"><TaskContext taskId={task.id} revision={task.revision} /></Disclosure>}
      </div>
      {children.length > 0 && <section className="task-children" aria-label={`Subtasks of ${task.goal.split('\n')[0]}`} data-indent={depth < 2}>
        <div className="task-children-heading"><Icon name="connections" /><span>Subtasks</span><span>{children.filter(child => child.status === 'completed').length} / {children.length}</span></div>
        <ul className="tasks"><AnimatePresence initial={false}>{children.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).map(child => <TaskRow key={child.id} task={child} controls={controls} onTarget={onTarget} onDismiss={onDismiss} onRestore={onRestore} childrenByParent={childrenByParent} depth={depth + 1} />)}</AnimatePresence></ul>
      </section>}
    </Disclosure>
    <div className="task-controls">
      {!onRestore && !complete && <>
        {canContinue ? <IconButton icon="play" label="Continue task" disabled={busy || Boolean(pending)} onClick={() => void control('resume')} /> :
          <IconButton icon="pause" label="Pause task" disabled={busy || Boolean(pending)} onClick={() => void control('pause')} />}
        {task.intent !== 'stop' && <IconButton icon="stop" label="Stop task" disabled={busy || Boolean(pending)} onClick={() => void control('stop')} />}
      </>}
      {onRestore ? <IconButton icon="history" label="Restore task" onClick={() => onRestore(task.id)} /> : <IconButton icon="archive" label="Dismiss task" onClick={() => onDismiss(task.id)} />}
    </div>
    {(error || rejected?.error) && <InlineNotice tone="danger">{error ?? rejected?.error}</InlineNotice>}
    {threadOpen && <TaskThread task={task} onClose={() => setThreadOpen(false)} />}
  </DismissibleItem>;
}
export function Tasks({ tasks, controls, onTarget, onDismiss, dismissedTasks, onRestore, query = '' }: { tasks: Task[]; controls: LocalState['controls']; onTarget(id: string): void; onDismiss(id: string): void; dismissedTasks: string[]; onRestore?(id: string): void; query?: string }) {
  if (!tasks.length) return null;
  const search = query.trim().toLocaleLowerCase();
  const visible = tasks.filter(task => {
    if (task.purpose === 'memory-review' || dismissedTasks.includes(task.id) !== Boolean(onRestore)) return false;
    const result = (task.continuation as { result?: { summary?: string; files?: { path: string }[] } } | null)?.result;
    return !search || [task.goal, task.waitReason, result?.summary, ...result?.files?.map(file => file.path) ?? []].some(text => text?.toLocaleLowerCase().includes(search));
  });
  const ids = new Set(visible.map(task => task.id)), childrenByParent = new Map<string, Task[]>();
  for (const task of visible) if (task.parentId && ids.has(task.parentId)) childrenByParent.set(task.parentId, [...childrenByParent.get(task.parentId) ?? [], task]);
  return <><ul className="tasks" aria-label={onRestore ? 'Dismissed tasks' : 'Tasks'}><AnimatePresence initial={false}>{visible.filter(task => !task.parentId || !ids.has(task.parentId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).map(task => <TaskRow key={task.id} task={task} controls={controls} onTarget={onTarget} onDismiss={onDismiss} onRestore={onRestore} childrenByParent={childrenByParent} />)}</AnimatePresence></ul>{onRestore && !visible.length && <p className="dismissed-empty">{search ? 'No matching tasks.' : 'No dismissed tasks.'}</p>}</>;
}
