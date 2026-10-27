import { protectedTaskIds } from '../../../../packages/protocol/src/dismissal.ts';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { DismissibleItem } from './design-system/dismissible-item.tsx';
import { taskQuestion } from '../../../../packages/protocol/src/questions.ts';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Task, TaskControl } from '../../../../packages/protocol/src/work.ts';
import type { LocalState } from '../../../../packages/protocol/src/index.ts';
import { Icon, IconButton, InlineNotice } from './design-system/components.tsx';
import './tasks.css';
import { TaskThread } from './task-thread.tsx';
import { ScrollLoader } from './scroll-loader.tsx';
import { panelSpring } from './design-system/disclosure.tsx';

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

function TaskChildren({ id, expanded, children }: { id: string; expanded: boolean; children: ReactNode }) {
  const reduced = useReducedMotion(), content = useRef<HTMLUListElement>(null);
  const [height, setHeight] = useState<number>(), [revealed, setRevealed] = useState(expanded);
  useLayoutEffect(() => {
    if (!expanded || !content.current) return;
    setRevealed(true);
    const measure = () => { if (!content.current!.getClientRects().length) return; const next = content.current!.getBoundingClientRect().height; setHeight(previous => previous !== undefined && Math.abs(previous - next) < .5 ? previous : next); };
    measure(); const observer = new ResizeObserver(measure); observer.observe(content.current);
    return () => observer.disconnect();
  }, [expanded]);
  return <motion.div className="task-children-clip" inert={!expanded} aria-hidden={!expanded} hidden={!expanded && !revealed}
    initial={false} animate={{ height: expanded ? height ?? 'auto' : 0 }}
    transition={reduced ? { duration: 0 } : panelSpring} onAnimationComplete={() => setRevealed(expanded)}
    style={{ overflow: 'hidden' }}>
    <ul className="tasks task-children-list" id={id} ref={content}><AnimatePresence initial={false}>{children}</AnimatePresence></ul>
  </motion.div>;
}
function TaskRow({ task, controls, onTarget, onDismiss, onRestore, childrenByParent, dismissibleIds, depth = 0 }: { task: Task; controls: LocalState['controls']; onTarget(id: string): void; onDismiss(id: string): void; onRestore?(id: string): void; childrenByParent: Map<string, Task[]>; dismissibleIds: ReadonlySet<string>; depth?: number }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [subtasksExpanded, setSubtasksExpanded] = useState(true);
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
  const complete = task.status === 'completed';
  const children = childrenByParent.get(task.id) ?? [];
  const canContinue = task.intent !== 'run' || task.status === 'waiting' || task.status === 'failed';
  const direct = (task.continuation as { directToolkit?: unknown; result?: { value?: { error?: string } } } | null);
  const browserOwner = task.status === 'waiting' && Boolean((task.continuation as { browserOwner?: string } | null)?.browserOwner);
  async function control(kind: TaskControl['kind']) {
    setBusy(true); setError(undefined);
    try { await window.ada.controlTask(task.id, task.revision, kind); }
    catch { setError('Could not save that control. Try again.'); }
    finally { setBusy(false); }
  }
  return <DismissibleItem className="task-row" data-status={task.status} data-history={Boolean(onRestore)}>
    <div className="task-row-main">
      <Icon name={complete ? 'check' : task.status === 'failed' ? 'alert' : task.intent === 'stop' ? 'stop' : 'clock'} />
      <div className="task-row-copy"><button className="task-title" onClick={() => setThreadOpen(true)} title={task.goal}>{task.goal.split('\n')[0]}</button>
        <div className="task-row-meta"><span className="task-status">{pending ? `${pending.command.kind === 'stop' ? 'Stop' : pending.command.kind === 'pause' ? 'Pause' : 'Continue'} pending` : status(task)}</span><span className="task-elapsed" title="Active working time">{elapsedLabel}</span></div>
        {task.waitReason && <p className="task-wait">{task.waitReason}</p>}
      </div>
    </div>
      {children.length > 0 && <section className="task-children" aria-label={`Subtasks of ${task.goal.split('\n')[0]}`} data-indent={depth < 2}>
        <button type="button" className="task-children-heading" aria-expanded={subtasksExpanded} aria-controls={`subtasks-${task.id}`} aria-label={`${subtasksExpanded ? 'Hide' : 'Show'} subtasks of ${task.goal.split('\n')[0]}`} onClick={() => setSubtasksExpanded(value => !value)}><Icon name="connections" /><span>Subtasks</span><span className="task-children-count">{children.filter(child => child.status === 'completed').length} / {children.length}</span><Icon name="chevron" className="task-children-chevron" /></button>
        <TaskChildren id={`subtasks-${task.id}`} expanded={subtasksExpanded}>{children.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)).map(child => <TaskRow key={child.id} task={child} controls={controls} onTarget={onTarget} onDismiss={onDismiss} onRestore={onRestore} childrenByParent={childrenByParent} dismissibleIds={dismissibleIds} depth={depth + 1} />)}</TaskChildren>
      </section>}
    <div className="task-controls">
      {!direct?.directToolkit && <IconButton icon="reply" label={taskQuestion(task) ? 'Answer in chat' : 'Discuss task'} onClick={() => onTarget(task.id)} />}
      {browserOwner && <IconButton icon="window" label="Open task browser" onClick={() => { void window.ada.showTaskBrowser(task.id).catch(error => setError(error instanceof Error ? error.message : 'Could not open the browser.')); }} />}
      {!onRestore && !complete && <>
        {canContinue ? <IconButton icon="play" label="Continue task" disabled={busy || Boolean(pending)} onClick={() => void control('resume')} /> :
          <IconButton icon="pause" label="Pause task" disabled={busy || Boolean(pending)} onClick={() => void control('pause')} />}
        {task.intent !== 'stop' && <IconButton icon="stop" label="Stop task" disabled={busy || Boolean(pending)} onClick={() => void control('stop')} />}
      </>}
      {onRestore ? <IconButton icon="history" label="Restore task" onClick={() => onRestore(task.id)} /> : <IconButton icon="archive" label="Dismiss task" disabled={!dismissibleIds.has(task.id)} onClick={() => onDismiss(task.id)} />}
    </div>
    {Boolean(direct?.directToolkit) && direct?.result?.value?.error && <InlineNotice tone="danger">{direct.result.value.error}</InlineNotice>}
    {(error || rejected?.error) && <InlineNotice tone="danger">{error ?? rejected?.error}</InlineNotice>}
    {threadOpen && <TaskThread task={task} onClose={() => setThreadOpen(false)} />}
  </DismissibleItem>;
}
export function Tasks({ tasks, controls, onTarget, onDismiss, dismissedTasks, onRestore, query = '', protectedIds: suppliedProtectedIds }: { tasks: Task[]; controls: LocalState['controls']; onTarget(id: string): void; onDismiss(id: string): void; dismissedTasks: string[]; onRestore?(id: string): void; query?: string; protectedIds?: ReadonlySet<string> }) {
  const [limit, setLimit] = useState(20), restoring = Boolean(onRestore);
  useEffect(() => setLimit(20), [query, restoring]);
  if (!tasks.length) return null;
  const search = query.trim().toLocaleLowerCase();
  const protectedIds = suppliedProtectedIds ?? protectedTaskIds(tasks, { controls, outbox: [], draft: '' });
  const hidden = new Set(dismissedTasks.filter(id => !protectedIds.has(id)));
  const visible = tasks.filter(task => {
    if (task.purpose === 'memory-review' || hidden.has(task.id) !== Boolean(onRestore)) return false;
    const result = (task.continuation as { result?: { summary?: string; files?: { path: string }[] } } | null)?.result;
    return !search || [task.goal, task.waitReason, result?.summary, ...result?.files?.map(file => file.path) ?? []].some(text => text?.toLocaleLowerCase().includes(search));
  });
  const dismissibleIds = new Set(tasks.filter(task => !protectedIds.has(task.id)).map(task => task.id));
  const ids = new Set(visible.map(task => task.id)), childrenByParent = new Map<string, Task[]>();
  for (const task of visible) if (task.parentId && ids.has(task.parentId)) childrenByParent.set(task.parentId, [...childrenByParent.get(task.parentId) ?? [], task]);
  const roots = visible.filter(task => !task.parentId || !ids.has(task.parentId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  return <><ul className="tasks" aria-label={onRestore ? 'Dismissed tasks' : 'Tasks'}><AnimatePresence initial={false}>{roots.slice(0, limit).map(task => <TaskRow key={task.id} task={task} controls={controls} onTarget={onTarget} onDismiss={onDismiss} onRestore={onRestore} childrenByParent={childrenByParent} dismissibleIds={dismissibleIds} />)}</AnimatePresence></ul><ScrollLoader cursor={roots.length > limit ? limit : null} load={() => setLimit(value => value + 20)} label="Loading more tasks…" />{!visible.length && (onRestore || search) && <p className="dismissed-empty">{search ? 'No matching tasks.' : 'No dismissed tasks.'}</p>}</>;
}
