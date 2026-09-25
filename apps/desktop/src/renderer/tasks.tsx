import { useState } from 'react';
import type { Task, TaskControl } from '../../../../packages/protocol/src/work.ts';
import type { LocalState } from '../../../../packages/protocol/src/index.ts';
import { Icon, IconButton, InlineNotice } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import './tasks.css';

function status(task: Task) {
  if (task.status === 'recovering') return task.intent === 'stop' ? 'Stopping' : 'Checking earlier work';
  if (task.intent === 'pause') return 'Paused';
  return { ready: 'Ready', running: 'Working', waiting: 'Waiting', completed: 'Done', failed: 'Failed', stopped: 'Stopped' }[task.status];
}
function TaskRow({ task, controls, onTarget }: { task: Task; controls: LocalState['controls']; onTarget(id: string): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const pending = controls?.find(entry => entry.command.taskId === task.id && !entry.error);
  const rejected = controls?.find(entry => entry.command.taskId === task.id && entry.error);
  const complete = task.status === 'completed';
  const canContinue = task.intent !== 'run' || task.status === 'waiting' || task.status === 'failed';
  const result = (task.continuation as { result?: { summary?: string; files?: { path: string }[] } } | null)?.result;
  async function control(kind: TaskControl['kind']) {
    setBusy(true); setError(undefined);
    try { await window.ada.controlTask(task.id, task.revision, kind); }
    catch { setError('Could not save that control. Try again.'); }
    finally { setBusy(false); }
  }
  return <li className="task-row" data-status={task.status}>
    <Disclosure title={<><Icon name={complete ? 'check' : task.intent === 'stop' ? 'stop' : 'clock'} />
        <span className="task-title">{task.goal.split('\n')[0]}</span>
        <span className="task-status">{pending ? `${pending.command.kind === 'stop' ? 'Stop' : pending.command.kind === 'pause' ? 'Pause' : 'Continue'} pending` : status(task)}</span>
      </>}>
      <div className="task-detail">
        <p>{task.goal}</p>
        {task.waitReason && <p className="task-wait">{task.waitReason}</p>}
        {complete && result?.summary && <p>{result.summary}</p>}
        {complete && result?.files?.length ? <ul className="task-files">{result.files.map(file => <li key={file.path}><Icon name="document" /><span>{file.path}</span></li>)}</ul> : null}
        <IconButton icon="reply" label="Discuss this task" onClick={() => onTarget(task.id)} />
      </div>
    </Disclosure>
    {!complete && <div className="task-controls">
      {canContinue ? <IconButton icon="play" label="Continue task" disabled={busy || Boolean(pending)} onClick={() => void control('resume')} /> :
        <IconButton icon="pause" label="Pause task" disabled={busy || Boolean(pending)} onClick={() => void control('pause')} />}
      {task.intent !== 'stop' && <IconButton icon="stop" label="Stop task" disabled={busy || Boolean(pending)} onClick={() => void control('stop')} />}
    </div>}
    {(error || rejected?.error) && <InlineNotice tone="danger">{error ?? rejected?.error}</InlineNotice>}
  </li>;
}
export function Tasks({ tasks, controls, onTarget }: { tasks: Task[]; controls: LocalState['controls']; onTarget(id: string): void }) {
  if (!tasks.length) return null;
  return <ul className="tasks" aria-label="Tasks">{tasks.map(task => <TaskRow key={task.id} task={task} controls={controls} onTarget={onTarget} />)}</ul>;
}
