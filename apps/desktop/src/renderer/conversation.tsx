import { dismissalPolicy } from '../../../../packages/protocol/src/dismissal.ts';
import { DismissibleItem } from './design-system/dismissible-item.tsx';
import { AttachmentChips } from './attachments.tsx';
import { DeliveredFile } from './delivered-files.tsx';
import { TaskQuestion } from './task-question.tsx';
import { taskQuestion } from '../../../../packages/protocol/src/questions.ts';
import { useEffect, useMemo, useState } from 'react';
import type { Task, TaskProgress } from '../../../../packages/protocol/src/work.ts';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Snapshot, LocalState } from '../../../../packages/protocol/src/index.ts';
import { Icon, IconButton, MessageRow } from './design-system/components.tsx';
import { conversationTaskAnswers, taskAnswerDismissed, taskAnswerText } from '../../../../packages/protocol/src/conversation-visibility.ts';
import { StopReply } from './reply-control.tsx';
import { ReplyProgress } from './reply-progress.tsx';
import './conversation.css';
import { InteractiveView } from './interactive-view.tsx';
import { Markdown } from './markdown.tsx';
import { TaskThread } from './task-thread.tsx';
import { MemoryUsed } from './recall-evidence.tsx';

function TaskAnswerLink({ id, task, label, fallbackGoal }: { id: string; task?: Task; label?: string; fallbackGoal?: string }) {
  const [open, setOpen] = useState(false);
  const goal = task?.goal ?? fallbackGoal ?? 'Task answer', text = label ?? goal;
  return <><button type="button" className="task-answer-origin" title={text} aria-label={`Open task thread: ${text}`} onClick={() => setOpen(true)}>
    <span>{text}</span><Icon name="arrow" />
  </button>{open && <TaskThread task={task ?? { id, goal, waitReason: null, continuation: null }} onClose={() => setOpen(false)} />}</>;
}

function taskStartSummary(goal:string,summary?:string){
  const text=(summary?.trim()||goal.split(/(?<=[.!?])\s/u)[0]||goal).replace(/\s+/g,' ').trim();
  const characters=[...text];
  return characters.length<=160?text:characters.slice(0,157).join('').replace(/\s+\S*$/u,'')+'…';
}

function TaskMessages({ task }: { task: Task }) {
  const [items, setItems] = useState<TaskProgress>([]);
  const state = task.continuation as { providerFailure?: { message: string } } | null;
  const failure = task.intent === 'run' && task.status === 'waiting' ? state?.providerFailure : undefined;
  useEffect(() => {
    let alive = true;
    const read = () => { void window.ada.taskProgress(task.id).then(items => { if (alive) setItems(items.filter(item => item.message)); }).catch(() => {}); };
    read(); const timer = task.intent === 'run' && !['completed', 'failed', 'stopped'].includes(task.status) ? setInterval(read, 2000) : undefined;
    return () => { alive = false; clearInterval(timer); };
  }, [task.id, task.status, task.intent]);
  return <>{failure && <li className="handling-error task-provider-error"><Icon name="alert" /><span role="alert">{failure.message}</span></li>}
    {items.slice().reverse().map(item => <li className="ada-response task-interim-response" key={item.at}><span className="response-author">Ada</span><Markdown text={item.text} /></li>)}</>;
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

export function Conversation({ snapshot, dismissed, dismissedTaskAnswers = new Set(), onDismiss, onDismissTaskAnswer, onInspect, history = false, onRestore, onRestoreTaskAnswer, controls, pendingInputs = [], draft = '', draftTargetId, visibleLimit, onTotal, ready = true, connectionEpoch = 0 }: { controls?: LocalState['controls']; pendingInputs?: LocalState['outbox']; draft?: string; draftTargetId?: string; snapshot: Snapshot; dismissed: Set<string>; dismissedTaskAnswers?: Set<string>; onDismiss?(id: string): void; onDismissTaskAnswer?(id: string): void; onInspect(id: string): void; history?: boolean; onRestore?(id: string): void; onRestoreTaskAnswer?(id: string): void; visibleLimit?: number; onTotal?(count: number): void; ready?: boolean; connectionEpoch?: number }) {
  const reduced = useReducedMotion();
  const handlingById = useMemo(() => new Map(snapshot.handling?.map(item => [item.commandId, item])), [snapshot.handling]);
  const files = useMemo(() => (snapshot.tasks ?? []).filter(task => task.status === 'completed').flatMap(task => {
    const result = (task.continuation as { result?: { files?: { path: string }[] } } | null)?.result;
    return result?.files?.map(file => ({ taskId: task.id, path: file.path })) ?? [];
  }), [snapshot.tasks]);
  const policy = dismissalPolicy(snapshot, { controls, outbox: pendingInputs, draft, draftTargetId });
  const hiddenInputs = new Set([...dismissed].filter(id => !policy.protectedInputIds.has(id)));
  const hiddenAnswers = new Set([...dismissedTaskAnswers].filter(id => !policy.protectedTaskIds.has(id)));
  const timeline: { sequence: number; node: React.ReactNode }[] = [];
  const legacySequence = (at: string) => (snapshot.messages.filter(message => message.receivedAt <= at).at(-1)?.sequence ?? 0) + .5;
  snapshot.messages.filter(message => hiddenInputs.has(message.commandId) === history).forEach(message => {
    const handling = handlingById.get(message.commandId);
    const relatedTaskIds = new Set([...(handling?.taskIds ?? []), ...(snapshot.tasks ?? []).filter(task => task.sourceCommandId === message.commandId).map(task => task.id)]);
    const relatedFiles = files.filter(file => relatedTaskIds.has(file.taskId));
    const tasks = (snapshot.tasks ?? []).filter(task => relatedTaskIds.has(task.id) && !task.parentId && task.purpose !== 'memory-review');
    const stopped = handling?.stopped || tasks.some(task => task.status === 'stopped');
    const failed = handling?.status === 'failed' || tasks.some(task => task.status === 'failed');
    const processing = handling?.status === 'interpreting' || tasks.some(task => !['completed', 'failed', 'stopped'].includes(task.status));
    const processed = handling?.status === 'handled' && !stopped && !failed && !processing;
    const receipt = stopped ? { label: 'Stopped', icon: 'stop' as const, state: 'stopped' }
      : failed ? { label: 'Failed', icon: 'alert' as const, state: 'failed' }
      : processing ? { label: 'Processing', icon: 'clock' as const, state: 'processing' }
      : processed ? { label: 'Fully processed', icon: 'check' as const, state: 'processed' }
      : handling?.status === 'needs_input' ? { label: 'Needs input', icon: 'reply' as const, state: 'needs-input' }
      : { label: 'Received', icon: 'circle' as const, state: 'received' };
    handling?.consequences.forEach((item, index) => {
      if (!['reply', 'clarify', 'hold'].includes(item.kind)) return;
      const taskId = handling.taskReplies?.find(reply => reply.ordinal === index)?.taskId;
      const task = snapshot.tasks?.find(task => task.id === taskId);
      if (task && taskAnswerText(task) !== undefined) return;
      timeline.push({ sequence: handling.deliveries?.[index]?.sequence ?? (task ? legacySequence(task.updatedAt) : message.sequence + .1), node:
        <DismissibleItem className="ada-response" key={`reply/${message.commandId}/${index}`} data-task-id={taskId} data-source-command-id={message.commandId} initial={false}>
          <div className="task-answer-heading"><span className="response-author">Ada</span>{item.kind === 'reply' && <span className="message-actions"><MemoryUsed scope={{ commandId: message.commandId }} receiptIds={handling.recallIds} revision={handling.revision} sequence={snapshot.sequence} ready={ready} connectionEpoch={connectionEpoch} /></span>}</div><Markdown text={item.kind === 'hold' ? item.question : 'text' in item ? item.text : ''} files={taskId ? files.filter(file => file.taskId === taskId) : relatedFiles.length ? relatedFiles : files} />
          {item.kind === 'reply' && item.view && <InteractiveView document={item.view} disabled={history} />}
          {taskId && <TaskAnswerLink id={taskId} task={task} />}
          {task?.status === 'completed' && (task.continuation as { result?: { files?: { path: string; hash: string; bytes: number }[] } } | null)?.result?.files?.map(file => <DeliveredFile key={file.path} taskId={task.id} file={file} />)}
        </DismissibleItem> });
    });
    timeline.push({ sequence: message.sequence, node: <DismissibleItem key={message.commandId} data-command-id={message.commandId} className="conversation-turn">
      <ol className="turn-messages">
      <MessageRow onDismiss={!history && onDismiss && policy.input(message.commandId) ? () => onDismiss(message.commandId) : undefined} onRestore={history && onRestore ? () => onRestore(message.commandId) : undefined} onInspect={() => onInspect(message.commandId)} metadata={<>
        <span className={`message-receipt-status receipt-${receipt.state}`} title={receipt.label}><span className="sr-only">{receipt.label}</span><Icon name={receipt.icon} /></span>
        <time dateTime={message.receivedAt}>{new Date(message.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
      </>}>{message.content}<AttachmentChips items={message.attachments} /></MessageRow>
      <AnimatePresence>{!history && handling && ['pending', 'interpreting'].includes(handling.status) && <motion.li key="thinking" className="thinking-row"
        initial={{ height: reduced ? 'auto' : 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: reduced ? 'auto' : 0, opacity: 0 }}
        transition={{ duration: reduced ? 0 : .18 }}>
        <div><ReplyProgress commandId={message.commandId} pending={handling.status === 'pending'} /><StopReply commandId={message.commandId} /></div>
      </motion.li>}</AnimatePresence>
      {handling?.consequences.map((item, index) => {
        if(item.kind!=='start')return null;
        const ordinal=handling.consequences.slice(0,index).filter(prior=>prior.kind==='start'||'taskId' in prior).length;
        const id=handling.taskIds[ordinal],label=taskStartSummary(item.goal,item.summary);
        return <li className="task-start-response" key={index}><Icon name="tasks" /><span><small>Ada started a task</small>
          {id?<TaskAnswerLink id={id} task={snapshot.tasks?.find(task=>task.id===id)} label={label} fallbackGoal={item.goal}/>:<span>{label}</span>}
        </span></li>;
      })}
      {!history && snapshot.tasks?.filter(task => !task.parentId && task.purpose !== 'memory-review' && task.sourceCommandId === message.commandId).map(task => <TaskMessages key={task.id} task={task} />)}
      {!history && handling?.status === 'failed' && <HandlingError id={message.commandId} message={handling.error} />}
      {!history && handling?.stopped && <HandlingError id={message.commandId} stopped />}
    </ol></DismissibleItem> });
  });
  for (const task of conversationTaskAnswers(snapshot)) {
    if (taskAnswerDismissed(task, hiddenInputs, hiddenAnswers) !== history) continue;
    const allowed = history || (task.sourceCommandId ? policy.input(task.sourceCommandId) : policy.task(task));
    const action = !allowed ? undefined : task.sourceCommandId ? history ? onRestore : onDismiss : history ? onRestoreTaskAnswer : onDismissTaskAnswer;
    const identity = task.sourceCommandId ?? task.id;
    const state = task.continuation as { answerDelivery?: { sequence: number; at: string }; result?: { summary?: string; recall?: { receiptId: string }; files?: { path: string; hash: string; bytes: number }[] } } | null;
    timeline.push({ sequence: state?.answerDelivery?.sequence ?? legacySequence(task.updatedAt), node:
      <DismissibleItem className="ada-response task-finish-response" data-task-id={task.id} data-source-command-id={task.sourceCommandId} data-status={task.status} key={`answer/${task.id}`} initial={false}>
        <div><div className="task-answer-heading"><span className="response-author">Ada</span><span className="message-actions">
          <MemoryUsed scope={{ taskId: task.id }} receiptIds={state?.result?.recall ? [state.result.recall.receiptId] : undefined} revision={task.revision} sequence={snapshot.sequence} ready={ready} connectionEpoch={connectionEpoch} />
          {action && <IconButton icon={history ? 'history' : 'archive'} label={history ? 'Restore to conversation' : 'Dismiss task answer'} onClick={() => action(identity)} />}
        </span></div><Markdown text={taskAnswerText(task) ?? task.waitReason ?? task.goal} files={files.filter(file => file.taskId === task.id)} />
          <TaskAnswerLink id={task.id} task={task} />
          {task.status === 'completed' && state?.result?.files?.map(file => <DeliveredFile key={file.path} taskId={task.id} file={file} />)}
        </div>
      </DismissibleItem> });
  }
  useEffect(() => { onTotal?.(timeline.length); }, [timeline.length, onTotal]);
  return <AnimatePresence initial={false}>{timeline.sort((a, b) => a.sequence - b.sequence).slice(visibleLimit === undefined ? 0 : -visibleLimit).map(item => item.node)}
    {!history && snapshot.tasks?.filter(task => taskQuestion(task)).map(task =>
      <TaskQuestion key={taskQuestion(task)!.id} task={task} controls={controls} />)}</AnimatePresence>;
}
