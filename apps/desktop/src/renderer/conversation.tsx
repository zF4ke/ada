import { AttachmentChips } from './attachments.tsx';
import { DeliveredFile } from './delivered-files.tsx';
import { TaskQuestion } from './task-question.tsx';
import { taskQuestion } from '../../../../packages/protocol/src/questions.ts';
import { useEffect, useMemo, useState } from 'react';
import type { Task, TaskProgress } from '../../../../packages/protocol/src/work.ts';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Snapshot, LocalState } from '../../../../packages/protocol/src/index.ts';
import { Icon, MessageRow } from './design-system/components.tsx';
import { StopReply } from './reply-control.tsx';
import { ReplyProgress } from './reply-progress.tsx';
import './conversation.css';
import { InteractiveView } from './interactive-view.tsx';
import { Markdown } from './markdown.tsx';

function TaskMessages({ task }: { task: Task }) {
  const [items, setItems] = useState<TaskProgress>([]);
  useEffect(() => {
    let alive = true;
    const read = () => { void window.ada.taskProgress(task.id).then(items => { if (alive) setItems(items.filter(item => item.message)); }).catch(() => {}); };
    read(); const timer = task.intent === 'run' && !['completed', 'failed', 'stopped'].includes(task.status) ? setInterval(read, 2000) : undefined;
    return () => { alive = false; clearInterval(timer); };
  }, [task.id, task.status, task.intent]);
  return <>{items.slice().reverse().map(item => <li className="ada-response task-interim-response" key={item.at}><span className="response-author">Ada</span><Markdown text={item.text} /></li>)}</>;
}

function HandlingError({ id, message, stopped = false }: { id: string; message?: string; stopped?: boolean }) {
  const [retrying, setRetrying] = useState(false), [error, setError] = useState<string>();
  async function retry() {
    setRetrying(true); setError(undefined);
    try { await window.ada.retryInput(id); }
    catch { setError('Could not retry. Check the connection and try again.'); }
    finally { setRetrying(false); }
  }
  return <li className={`handling-error ${stopped ? 'reply-stopped' : ''}`}><Icon name={stopped ? 'stop' : 'alert'} /><span role={stopped ? 'status' : 'alert'}>{stopped ? 'Reply stopped' : message}{error && <small>{error}</small>}</span><button className="text-button" disabled={retrying} onClick={() => void retry()}>Retry</button></li>;
}

export function Conversation({ snapshot, dismissed, onDismiss, onInspect, history = false, onRestore, controls }: { controls?: LocalState['controls']; snapshot: Snapshot; dismissed: Set<string>; onDismiss?(id: string): void; onInspect(id: string): void; history?: boolean; onRestore?(id: string): void }) {
  const reduced = useReducedMotion();
  const handlingById = useMemo(() => new Map(snapshot.handling?.map(item => [item.commandId, item])), [snapshot.handling]);
  const files = useMemo(() => (snapshot.tasks ?? []).filter(task => task.status === 'completed').flatMap(task => {
    const result = (task.continuation as { result?: { files?: { path: string }[] } } | null)?.result;
    return result?.files?.map(file => ({ taskId: task.id, path: file.path })) ?? [];
  }), [snapshot.tasks]);
  return <AnimatePresence initial={false}>{snapshot.messages.filter(message => dismissed.has(message.commandId) === history).map(message => {
    const handling = handlingById.get(message.commandId);
    const relatedTaskIds = new Set([...(handling?.taskIds ?? []), ...(snapshot.tasks ?? []).filter(task => task.sourceCommandId === message.commandId).map(task => task.id)]);
    const relatedFiles = files.filter(file => relatedTaskIds.has(file.taskId));
    return <motion.li key={message.commandId} data-command-id={message.commandId} className="conversation-turn" initial={false}
      exit={{ opacity: 0, y: reduced ? 0 : -6, transition: { duration: reduced ? 0 : .18 } }}>
      <ol className="turn-messages">
      <MessageRow onDismiss={!history && onDismiss ? () => onDismiss(message.commandId) : undefined} onRestore={history && onRestore ? () => onRestore(message.commandId) : undefined} onInspect={() => onInspect(message.commandId)} metadata={<>
        <span className="sr-only">Saved</span><Icon name="check" />
        <time dateTime={message.receivedAt}>{new Date(message.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
      </>}>{message.content}<AttachmentChips items={message.attachments} /></MessageRow>
      <AnimatePresence>{!history && handling && ['pending', 'interpreting'].includes(handling.status) && <motion.li key="thinking" className="thinking-row"
        initial={{ height: reduced ? 'auto' : 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: reduced ? 'auto' : 0, opacity: 0 }}
        transition={{ duration: reduced ? 0 : .18 }}>
        <div><ReplyProgress commandId={message.commandId} pending={handling.status === 'pending'} /><StopReply commandId={message.commandId} /></div>
      </motion.li>}</AnimatePresence>
      {handling?.consequences.map((item, index) => item.kind === 'start' ? <li className="task-start-response" key={index}>
        <Icon name="tasks" /><span><small>Ada started a task</small>{item.goal}</span>
      </li> : (item.kind === 'reply' || item.kind === 'clarify' || item.kind === 'hold') ?
        <li className="ada-response" key={index}><span className="response-author">Ada</span><Markdown text={item.kind === 'hold' ? item.question : item.text} files={relatedFiles.length ? relatedFiles : files} />{item.kind === 'reply' && item.view && <InteractiveView document={item.view} disabled={history} />}</li> : null)}
      {!history && snapshot.tasks?.filter(task => !task.parentId && task.purpose !== 'memory-review' && task.sourceCommandId === message.commandId).map(task => <TaskMessages key={task.id} task={task} />)}
      {snapshot.tasks?.filter(task => !task.parentId && task.sourceCommandId === message.commandId && ['completed', 'failed'].includes(task.status)).map(task => {
        const result = (task.continuation as { result?: { summary?: string; files?: { path: string; hash: string; bytes: number }[] } } | null)?.result;
        return <li className="task-finish-response" data-status={task.status} key={task.id}><Icon name={task.status === 'failed' ? 'alert' : 'check'} /><div><small>{task.status === 'failed' ? 'Task could not finish' : 'Task finished'}</small><Markdown text={result?.summary ?? task.waitReason ?? task.goal} files={files.filter(file => file.taskId === task.id)} />
          {task.status === 'completed' && result?.files?.map(file => <DeliveredFile key={file.path} taskId={task.id} file={file} />)}
        </div></li>;
      })}
      {!history && handling?.status === 'failed' && <HandlingError id={message.commandId} message={handling.error} />}
      {!history && handling?.stopped && <HandlingError id={message.commandId} stopped />}
    </ol></motion.li>;
  })}
    {!history && snapshot.tasks?.filter(task => taskQuestion(task)).map(task =>
      <TaskQuestion key={taskQuestion(task)!.id} task={task} controls={controls} />)}</AnimatePresence>;
}
