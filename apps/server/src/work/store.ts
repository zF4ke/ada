import { parseOwnerAnswer, taskQuestion } from '../../../../packages/protocol/src/questions.ts';
import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { validateDelegation, delegationPolicy } from './delegation.ts';
import Ajv from 'ajv';
import { memoryReviewAdapters } from '../knowledge/review-jobs.ts';
import { ReviewPolicy } from '../knowledge/review-policy.ts';
import { canFollowReviewModel, reviewModelContinuation, reviewRoutePolicy, reviewRouteBinding, reviewRouteChanged } from './review-route.ts';
import type { ModelAttempt, ModelConfiguration } from '../../../../packages/protocol/src/models.ts';
import { modelRetryDelay, unclassifiedConnectionFailure, restartedInference, codexQuotaExhausted } from '../models/retry.ts';
import { isDeepStrictEqual } from 'node:util';
import { toolkitTools } from '../toolkit/tools.ts';
import { readTaskHistory, type HistoryQuery } from './history.ts';
import { readTaskGuidance } from './task-guidance-store.ts';
import { readTaskThread } from './task-thread.ts';
import { readThreadEvidence } from './task-thread-evidence.ts';
import { taskClock } from './task-clock.ts';
import { compactTaskTransition } from './journal-compaction.ts';
import { readContextJson, storeContextJson } from '../context-storage.ts';
import { conversationTasks, inheritTaskContext, resolveTaskContext } from './follow-up.ts';
import type { ChatMessage } from '../models/request.ts';
import { liveProcessEffect, liveProcessEffectSql } from './process-effect.ts';
import { projectTaskProgress, taskProgressPolicy, type ProgressAttempt } from './task-progress.ts';
import { registeredDeferredTools, resolveToolDiscovery, type ToolFamily } from './tool-catalog.ts';
import { discoveredToolNames } from './tool-discovery-store.ts';
import { indexedPublicDocuments } from './public-reader.ts';
import { completionInputWaitReason, deferredCompletion, hasPendingCompletionInput, pendingCompletionInputSql } from './completion-input.ts';
import type { Task, TaskClaim, TaskCommand, TaskEvent, WorkSnapshot, OperationRequest, WorkAttempt, AttemptObservation, Resource } from '../../../../packages/protocol/src/work.ts';

const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
const conflict = (message: string): never => { throw new CommandError('conflict', message); };
const uuid = (id: string) => typeof id === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const terminal = (task: Task) => ['completed', 'failed', 'stopped'].includes(task.status);
const validateDirectToolkit = new Ajv({ strict: false }).compile(toolkitTools.find(tool => tool.function.name === 'toolkit_action')!.function.parameters);
function steeredContinuation(task: Task, goal: string) {
  const prior = task.continuation as { version?: number; stage?: string; step?: string; messages?: { role: string; tool_calls?: unknown[] }[]; coordinationCursor?: number } | null;
  if (prior?.version !== 1 || !Array.isArray(prior.messages) || !['model', 'tools'].includes(prior.stage ?? '')) return null;
  // The last tools-stage message proposes effects which the new goal supersedes.
  // Their committed or in-flight outcomes stay in the journal for inspection.
  const last = prior.messages.at(-1);
  const messages = prior.stage === 'tools' && last?.role === 'assistant' && last.tool_calls?.length ? prior.messages.slice(0, -1) : prior.messages;
  return { version: 1, step: randomUUID(), stage: 'model', messages: [...messages, { role: 'user', content: JSON.stringify({ ownerSteering: { goal },
    priorExecution: { supersededStep: prior.step, evidenceTool: 'read_task_history', retained: true } }) }],
    ...(prior.coordinationCursor === undefined ? {} : { coordinationCursor: prior.coordinationCursor }) };
}
const taskQuery = `SELECT task_id AS id,parent_task_id AS parentId,source_command_id AS sourceCommandId,
  goal,model,intent,status,revision,continuation,worker_generation AS generation,wait_reason AS waitReason,
  created_at AS createdAt,updated_at AS updatedAt,purpose FROM task`;
const attemptQuery = `SELECT a.attempt_id AS id,a.operation_id AS operationId,o.task_id AS taskId,
  o.task_revision AS taskRevision,o.worker_generation AS generation,a.attempt_number AS number,
  o.adapter,o.request,a.outcome,a.admitted_at AS admittedAt,a.sent_at AS sentAt,a.ended_at AS endedAt,
  a.retry_at AS retryAt,a.released,a.result FROM operation_attempt a JOIN operation o USING(operation_id)`;

/** All methods execute synchronously on the private SQLite worker. No external work occurs here. */
export class WorkStore {
  constructor(private readonly db: Database.Database, private readonly checkContext: (taskId: string, activationId: string) => void, private readonly observeTerminal: (task: Task) => void = () => {}) {}

  task(id: string): Task | undefined {
    const row = this.db.prepare(`${taskQuery} WHERE task_id=?`).get(id) as Omit<Task, 'continuation' | 'dependencies'> & { continuation: string } | undefined;
    if (!row) return undefined;
    return { ...row, ...taskClock(this.db, id, row.revision), continuation: JSON.parse(row.continuation), dependencies: (this.db.prepare('SELECT prerequisite_id AS id FROM task_dependency WHERE task_id=? ORDER BY prerequisite_id').all(id) as { id: string }[]).map(row => row.id) };
  }
  taskGuidance(id: string) { this.requireTask(id); return readTaskGuidance(this.db, id); }
  conversationTasks(targetId:string|null,receivedAt:string){return conversationTasks(this.db,targetId,receivedAt);}
  inheritContext(taskId:string,sourceId:string,revision:number){
    const task=this.requireTask(taskId),source=this.requireTask(sourceId);
    const message=inheritTaskContext(this.db,task,source,revision);
    return this.change(task,'task.context-inherited',{continuation:{version:1,step:randomUUID(),stage:'model',messages:[message]}});
  }
  resolveTaskContext(taskId:string,messages:ChatMessage[]){return resolveTaskContext(this.db,taskId,messages);}
  runtimeSwitchReady(taskId: string, attemptId: string, request?: unknown, adapter = 'request_runtime_change'): 'ready' | 'waiting' | 'rejected' {
    const attempt = this.attempt(attemptId), task = this.task(taskId);
    if (!task || task.intent !== 'run' || !attempt || attempt.taskId !== taskId || !['request_runtime_change', 'request_engine_change'].includes(adapter) || attempt.adapter !== adapter || request !== undefined && !isDeepStrictEqual(attempt.request, request)) return 'rejected';
    try {
      this.rebaseProgress(taskId, attempt.taskRevision);
      const operation = this.db.prepare('SELECT activation_id AS activationId FROM operation WHERE operation_id=?').get(attempt.operationId) as { activationId: string | null };
      if (operation.activationId) this.checkContext(taskId, operation.activationId);
    } catch { return 'rejected'; }
    return attempt.outcome === 'pending' ? 'waiting' : attempt.outcome === 'succeeded' && attempt.released ? 'ready' : 'rejected';
  }
  private requireTask(id: string) { return this.task(id) ?? conflict('Unknown task.'); }
  private record(task: Task, kind: string) {
    const event = this.db.prepare('INSERT INTO task_transition(event_id,task_id,revision,kind,value,committed_at) VALUES(?,?,?,?,?,?)')
      .run(randomUUID(), task.id, task.revision, kind, JSON.stringify(compactTaskTransition(task, kind)), task.updatedAt);
    this.db.prepare("INSERT INTO client_event(event_id,conversation_id,task_event_sequence,kind,committed_at) VALUES(?,'main',?,'task.changed',?)")
      .run(randomUUID(), event.lastInsertRowid, task.updatedAt);
    this.db.prepare("INSERT INTO pending_delivery(delivery_id,event_sequence,destination) VALUES(?,?,'desktop')").run(randomUUID(), event.lastInsertRowid);
  }
  private change(task: Task, kind: string, patch: Partial<Pick<Task, 'model' | 'goal' | 'intent' | 'status' | 'continuation' | 'generation' | 'waitReason'>>) {
    const next = { ...task, ...patch, revision: task.revision + 1, updatedAt: new Date().toISOString() };
    if (['completed', 'failed'].includes(next.status) && next.status !== task.status) {
      const sequence = (this.db.prepare('SELECT coalesce(max(sequence),0)+1 AS sequence FROM client_event').get() as { sequence: number }).sequence;
      next.continuation = { ...(next.continuation && typeof next.continuation === 'object' ? next.continuation : {}), answerDelivery: { sequence, at: next.updatedAt } };
    }
    this.db.prepare(`UPDATE task SET model=?,goal=?,intent=?,status=?,continuation=?,worker_generation=?,wait_reason=?,revision=?,updated_at=? WHERE task_id=? AND revision=?`)
      .run(next.model, next.goal, next.intent, next.status, JSON.stringify(next.continuation), next.generation, next.waitReason, next.revision, next.updatedAt, task.id, task.revision);
    this.record(next, kind); return next;
  }
  private hasUnreleased(id: string, allowLiveProcess = false) {
    // Releasing a process does not establish whether its external effect completed.
    return Boolean(this.db.prepare(`SELECT 1 FROM operation_attempt a JOIN operation o USING(operation_id) WHERE o.task_id=?
      AND (a.released=0 OR a.outcome IN ('pending','uncertain')) ${allowLiveProcess ? `AND NOT (${liveProcessEffectSql})` : ''} LIMIT 1`).get(id));
  }
  private hasCleanupPending(id: string) {
    // Stop ends scheduling after cleanup is proven. Unknown past effects stay in
    // the journal and still prevent a later Resume from dispatching new work.
    return Boolean(this.db.prepare(`SELECT 1 FROM operation o JOIN operation_attempt a USING(operation_id)
      WHERE o.task_id=? AND (a.released=0 OR a.outcome='pending'
        OR EXISTS(SELECT 1 FROM resource_claim r WHERE r.attempt_id=a.attempt_id)) LIMIT 1`).get(id));
  }
  rebaseProgress(id: string, revision: number) {
    const current = this.requireTask(id);
    if (current.revision <= revision) return revision;
    const observed = this.db.prepare('SELECT 1 FROM task_transition WHERE task_id=? AND revision=?').get(id, revision);
    const changedIntent = this.db.prepare(`SELECT 1 FROM task_transition WHERE task_id=? AND revision>? AND kind NOT IN
      ('task.claimed','task.advanced','task.worker-ended','task.settled','task.resource-wait','task.child-wait','task.woken','task.recovery') LIMIT 1`).get(id, revision);
    if (!observed || changedIntent) conflict('Task intent changed during interpretation.');
    return current.revision;
  }
  private dependencies(id: string, dependencies: string[]) {
    if (!Array.isArray(dependencies) || new Set(dependencies).size !== dependencies.length) invalid('Invalid task dependencies.');
    for (const prerequisite of dependencies) {
      this.requireTask(prerequisite);
      if (prerequisite === id || this.db.prepare(`WITH RECURSIVE edges(owner,target) AS (
        SELECT task_id,prerequisite_id FROM task_dependency UNION SELECT parent_task_id,task_id FROM task WHERE parent_task_id IS NOT NULL
      ), reachable(id) AS (
        SELECT target FROM edges WHERE owner=? UNION SELECT e.target FROM edges e JOIN reachable r ON e.owner=r.id
      ) SELECT 1 FROM reachable WHERE id=?`).get(prerequisite, id)) conflict('Task dependencies must not contain a cycle.');
    }
    this.db.prepare('DELETE FROM task_dependency WHERE task_id=?').run(id);
    for (const prerequisite of dependencies) this.db.prepare('INSERT INTO task_dependency VALUES(?,?)').run(id, prerequisite);
  }
  private ownedDescendants(taskId: string) {
    return (this.db.prepare(`WITH RECURSIVE owned(id,depth) AS (
      SELECT task_id,1 FROM task WHERE parent_task_id=? UNION ALL SELECT t.task_id,o.depth+1 FROM task t JOIN owned o ON t.parent_task_id=o.id
    ) SELECT id FROM owned ORDER BY depth,id`).all(taskId) as {id:string}[]).map(row=>this.requireTask(row.id));
  }
  private blockedAncestor(taskId: string) {
    return Boolean(this.db.prepare(`WITH RECURSIVE ancestors(id,parent,intent,status) AS (
      SELECT p.task_id,p.parent_task_id,p.intent,p.status FROM task t JOIN task p ON p.task_id=t.parent_task_id WHERE t.task_id=?
      UNION ALL SELECT p.task_id,p.parent_task_id,p.intent,p.status FROM task p JOIN ancestors a ON p.task_id=a.parent
    ) SELECT 1 FROM ancestors WHERE intent<>'run' OR status IN ('completed','failed','stopped') LIMIT 1`).get(taskId));
  }
  delegationAvailability(taskId: string) {
    const task=this.requireTask(taskId),maximum=delegationPolicy.maximumActiveChildren;
    if(task.parentId||task.purpose!=='owner')return{role:task.parentId?'worker':'automatic',parentTaskId:task.parentId,allowed:false,occupiedSlots:0,maximum,reason:'Only the owner root task can create children. Handle this part inline or ask the root to repartition it.'};
    const occupiedSlots=(this.db.prepare(`WITH RECURSIVE owned(id) AS (
      SELECT task_id FROM task WHERE parent_task_id=? UNION ALL SELECT t.task_id FROM task t JOIN owned o ON t.parent_task_id=o.id
    ) SELECT count(*) AS n FROM task t JOIN owned o ON o.id=t.task_id WHERE t.status NOT IN ('completed','stopped')
      OR EXISTS(SELECT 1 FROM operation p JOIN operation_attempt a USING(operation_id) WHERE p.task_id=t.task_id AND
        (a.released=0 OR EXISTS(SELECT 1 FROM resource_claim r WHERE r.attempt_id=a.attempt_id)))`).get(task.id) as {n:number}).n;
    const allowed=task.intent==='run'&&!terminal(task)&&task.status!=='recovering'&&occupiedSlots<maximum;
    return{role:'root',parentTaskId:null,allowed,occupiedSlots,maximum,reason:allowed?'Keep simple or tightly coupled work inline. Delegate only a substantial independent outcome.':occupiedSlots>=maximum?'The root already owns its active child budget. Integrate or finish existing work, wait for children, or continue inline.':'The owner root is paused, stopped, complete or reconciling execution.'};
  }
  private requireDelegation(taskId: string) {
    const budget=this.delegationAvailability(taskId);if(!budget.allowed)conflict(budget.reason);return budget;
  }
  private pauseOrigin(task: Task) {
    const pause=this.db.prepare("SELECT revision FROM task_transition WHERE task_id=? AND kind='task.pause' ORDER BY sequence DESC LIMIT 1").get(task.id) as {revision:number}|undefined;
    if(!pause)return undefined;
    const command=this.db.prepare(`SELECT c.receipt FROM task_command c,json_each(c.receipt) item
      WHERE json_extract(item.value,'$.id')=? AND json_extract(item.value,'$.revision')=? AND json_extract(item.value,'$.intent')='pause'
      ORDER BY c.rowid DESC LIMIT 1`).get(task.id,pause.revision) as {receipt:string}|undefined;
    return command?(JSON.parse(command.receipt) as Task[])[0]?.id:undefined;
  }
  private resumeInheritedChildren(root: Task, changed: Task[]) {
    const eligibleOrigins=new Set<string>([root.id]);let parent=root.parentId;
    while(parent){const ancestor=this.requireTask(parent);if(ancestor.intent==='run'&&!terminal(ancestor))eligibleOrigins.add(ancestor.id);parent=ancestor.parentId;}
    for(const child of this.ownedDescendants(root.id)){
      if(child.intent!=='pause'||terminal(child)||this.blockedAncestor(child.id))continue;
      const origin=this.pauseOrigin(child);if(!origin||origin===child.id||!eligibleOrigins.has(origin))continue;
      const question=taskQuestion(child);
      changed.push(this.change(child,'task.resumed',{intent:'run',generation:null,status:this.hasUnreleased(child.id)?'recovering':question?'waiting':'ready',waitReason:question?.question??null}));
    }
  }
  apply(command: TaskCommand, purpose: 'owner' | 'memory-review' = 'owner'): Task[] {
    if (!['owner', 'memory-review'].includes(purpose)) invalid('Invalid work purpose.');
    if (!command || !uuid(command.commandId) || !uuid(command.taskId)) invalid('Invalid task command identity.');
    if (!['start', 'steer', 'stop', 'pause', 'resume', 'answer'].includes(command.kind)) invalid('Unknown task command.');
    if (command.kind !== 'start' && (!Number.isSafeInteger(command.revision) || command.revision < 1)) invalid('Invalid task revision.');
    if ((command.kind === 'start' || command.kind === 'steer') && (typeof command.goal !== 'string' || !command.goal.trim() || command.goal.length > 64_000)) invalid('Provide a task goal.');
    return this.db.transaction(() => {
      const hash = fingerprint(command);
      const prior = this.db.prepare('SELECT fingerprint,receipt FROM task_command WHERE command_id=?').get(command.commandId) as { fingerprint: string; receipt: string } | undefined;
      if (prior) {
        if (prior.fingerprint !== hash) conflict('That command identity already has different content.');
        return JSON.parse(prior.receipt) as Task[];
      }
      const changed: Task[] = [];
      if (command.kind !== 'stop' && this.db.prepare('SELECT 1 FROM erased_task WHERE task_id=?').get(command.taskId)) conflict('This task used deleted context. Start a new task.');
      if (command.kind === 'start') {
        if (command.sourceCommandId && this.db.prepare(`SELECT 1 FROM input_command c JOIN knowledge_revision r ON r.revision_id=c.source_revision_id JOIN knowledge_erasure e ON e.record_id=r.record_id WHERE c.command_id=?`).get(command.sourceCommandId)) conflict('That source was deleted. Use a new input.');
        if (this.task(command.taskId)) conflict('That task already exists.');
        if (typeof command.model !== 'string' || !command.model.length) invalid('Choose a model for the task.');
        if (command.directToolkit !== undefined && (command.model !== 'local/toolkit' || !validateDirectToolkit(command.directToolkit))) invalid('Invalid direct application action.');
        if (command.model === 'local/toolkit' && !command.directToolkit) invalid('A direct application action is required.');
        if (command.parent) {
          const parent = this.requireTask(command.parent.id);
          if (parent.revision !== command.parent.revision || parent.intent !== 'run' || terminal(parent)) conflict('The parent task is no longer eligible to create child work.');
          this.requireDelegation(parent.id);
        }
        const now = new Date().toISOString();
        this.db.prepare(`INSERT INTO task(task_id,parent_task_id,source_command_id,goal,model,intent,status,revision,created_at,updated_at,purpose)
          VALUES(?,?,?,?,?,'run','ready',1,?,?,?)`).run(command.taskId, command.parent?.id ?? null, command.sourceCommandId ?? null, command.goal, command.model, now, now, purpose);
        this.dependencies(command.taskId, command.dependencies ?? []);
        if (command.directToolkit) this.db.prepare('UPDATE task SET continuation=? WHERE task_id=?').run(JSON.stringify({ version: 1, step: randomUUID(), stage: 'tools', messages: [], directToolkit: command.directToolkit }), command.taskId);
        const task = this.requireTask(command.taskId); this.record(task, 'task.started'); changed.push(task);
      } else {
        const task = this.requireTask(command.taskId);
        // Stop targets the explicit task identity, even if a progress update crossed the click.
        if (task.revision !== command.revision && !(command.kind === 'stop' && command.revision < task.revision)) conflict('The task changed. Refresh its revision before applying control.');
        if (task.status === 'completed' && !['stop', 'pause', 'resume'].includes(command.kind)) conflict('Completed work requires a new task.');
        if (command.kind === 'answer') {
          const question = taskQuestion(task);
          if (task.intent !== 'run' || !question || question.id !== command.questionId || this.hasUnreleased(task.id, true)) return conflict('This question is no longer waiting for an answer.');
          let answer;
          try { answer = parseOwnerAnswer(command.answer, question); } catch { return invalid('The answer does not match this question.'); }
          const state = task.continuation as { messages: unknown[]; ownerQuestion?: string; ownerQuestionId?: string; ownerQuestionMode?: string; ownerQuestionOptions?: unknown[]; offerId?: string; [key: string]: unknown };
          const { ownerQuestion, ownerQuestionId, ownerQuestionMode, ownerQuestionOptions, offerId, ...continued } = state;
          changed.push(this.change(task, 'task.answered', { status: 'ready', generation: null, waitReason: null,
            continuation: { ...continued, step: randomUUID(), messages: [...state.messages, { role: 'user', content: JSON.stringify({ question: question.question, answer }) }] } }));
        } else if (command.kind === 'steer') {
          if (task.model === 'local/toolkit') conflict('Choose a new application action to change its inputs.');
          if (task.intent !== 'run') conflict('Resume the task explicitly before steering it.');
          if (command.dependencies) this.dependencies(task.id, command.dependencies);
          changed.push(this.change(this.requireTask(task.id), 'task.steered', {
            goal: command.goal, continuation: steeredContinuation(task, command.goal), generation: null,
            status: this.hasUnreleased(task.id) ? 'recovering' : 'ready', waitReason: null,
          }));
        } else if (command.kind === 'resume') {
          if(this.blockedAncestor(task.id))conflict('Resume the paused or stopped ancestor before this child.');
          if (command.model !== undefined && (typeof command.model !== 'string' || !command.model.trim() || command.model.length > 256 || command.model === 'local/toolkit')) invalid('Choose a model for resumed work.');
          const model = task.model === 'local/toolkit' ? task.model : command.model ?? task.model;
          const prior = task.continuation as { version?: number; stage?: string; [key: string]: unknown } | null;
          // A new model needs a new inference identity. Keep tool receipts and pending tools intact.
          const changedModel = model !== task.model && task.status !== 'completed';
          const continuation = changedModel && prior?.version === 1 && prior.stage === 'model'
            ? { ...prior, step: randomUUID(), blocked: false, wakeAt: undefined, providerFailure: undefined, modelCorrection: undefined,
              modelAttemptId: undefined, transportFailures: 0, semanticRepairs: 0, contextFraction: undefined, contextHandoffRequested: undefined }
            : task.continuation;
          if (task.purpose === 'memory-review') this.db.prepare(`UPDATE memory_review_job SET budget_after_row=(SELECT coalesce(max(rowid),0) FROM operation_attempt) WHERE task_id=?`).run(task.id);
          const question = taskQuestion(task);
          changed.push(this.change(task, 'task.resumed', { intent: 'run', generation: null,
            ...(changedModel ? { model, continuation } : {}),
            status: task.status === 'completed' ? 'completed' : this.hasUnreleased(task.id) ? 'recovering' : question ? 'waiting' : 'ready', waitReason: question?.question ?? null }));
          if(!terminal(task))this.resumeInheritedChildren(this.requireTask(task.id),changed);
        } else {
          for (const target of [task, ...this.ownedDescendants(task.id)]) {
            if (terminal(target)) {
              // Preserve terminal results while inherited Stop prevents automatic reuse of failed work.
              if ((target.id === task.id || command.kind === 'stop' && target.status === 'failed') && target.status!=='stopped' && target.intent !== command.kind)
                changed.push(this.change(target, `task.${command.kind}`, { intent: command.kind }));
              continue;
            }
            if(target.intent==='stop'||command.kind==='pause'&&target.id!==task.id&&target.intent!=='run')continue;
            const unsettled = command.kind === 'stop' ? this.hasCleanupPending(target.id) : this.hasUnreleased(target.id);
            changed.push(this.change(target, `task.${command.kind}`, { intent: command.kind, generation: null,
              status: unsettled ? 'recovering' : command.kind === 'stop' ? 'stopped' : 'waiting',
              waitReason: unsettled ? 'Waiting for worker cleanup.' : command.kind === 'pause' ? 'Paused.' : null }));
          }
        }
      }
      this.db.prepare('INSERT INTO task_command VALUES(?,?,?)').run(command.commandId, hash, JSON.stringify(changed));
      return changed;
    })();
  }
  reviewBlocked() { return new ReviewPolicy(this.db).ownerActive(); }
  followReviewModel(model: string): Task[] {
    if (typeof model !== 'string' || !model || model.length > 256) invalid('Invalid selected review model.');
    return this.db.transaction(() => {
      const settings = this.db.prepare('SELECT enabled FROM memory_review_cursor WHERE id=1').get() as { enabled: number };
      if (!settings.enabled) return [];
      const configuration = this.selectedReviewConfiguration();
      const selected = reviewRouteBinding(configuration?.selected ?? model, configuration?.local);
      const tasks = this.db.prepare("SELECT t.task_id AS id FROM memory_review_job j JOIN task t ON t.task_id=j.task_id WHERE t.purpose='memory-review' AND t.intent='run' AND t.status IN ('ready','waiting') AND t.worker_generation IS NULL").all() as { id: string }[];
      const changed: Task[] = [];
      for (const { id } of tasks) {
        const task = this.requireTask(id);
        if (this.hasUnreleased(id) || this.db.prepare('SELECT 1 FROM control_hold WHERE task_id=?').get(id)) continue;
        const result = this.latestReviewModel(id);
        if (!reviewRouteChanged(task, selected, result) || !canFollowReviewModel(task, result)) continue;
        const operations = this.db.prepare(`SELECT o.operation_id AS operationId,o.adapter,a.outcome FROM operation o JOIN operation_attempt a USING(operation_id)
          WHERE o.task_id=? AND o.adapter<>'model' AND a.outcome='succeeded' AND a.released=1 ORDER BY a.rowid DESC LIMIT ?`).all(id, reviewRoutePolicy.retainedOperationLimit) as { operationId: string; adapter: string; outcome: string }[];
        this.db.prepare('DELETE FROM active_knowledge WHERE task_id=?').run(id);
        changed.push(this.change(task, 'task.review-model-changed', { model: selected.model, status: 'ready', waitReason: null,
          continuation: reviewModelContinuation(task, selected, operations) }));
      }
      return changed;
    })();
  }
  reviewBudget(taskId: string) {
    if (this.requireTask(taskId).purpose !== 'memory-review') return null;
    const count = this.db.prepare(`SELECT count(*) AS n FROM operation_attempt a JOIN operation o USING(operation_id)
      JOIN memory_review_job j ON j.task_id=o.task_id WHERE o.task_id=? AND o.adapter='model' AND a.rowid>j.budget_after_row`).get(taskId) as { n: number };
    return { used: count.n, limit: new ReviewPolicy(this.db).read().policy.maxModelCalls };
  }
  snapshot(includeReviews = true): WorkSnapshot {
    return this.db.transaction(() => ({
      sequence: (this.db.prepare('SELECT coalesce(max(sequence),0) AS n FROM task_transition').get() as { n: number }).n,
      tasks: (this.db.prepare(`SELECT task_id AS id FROM task ${includeReviews ? '' : "WHERE purpose='owner'"} ORDER BY created_at DESC,task_id DESC`).all() as { id: string }[]).map(row => this.requireTask(row.id)),
    }))();
  }
  maintenanceTasks() {
    return this.db.prepare(`SELECT task_id AS id,status,intent,revision,worker_generation AS generation,updated_at AS updatedAt FROM task`)
      .all() as Pick<Task, 'id' | 'status' | 'intent' | 'revision' | 'generation' | 'updatedAt'>[];
  }
  timedWaits() {
    return this.db.prepare(`SELECT task_id AS id,revision,json_extract(continuation,'$.wakeAt') AS wakeAt FROM task
      WHERE intent='run' AND status='waiting' AND json_extract(continuation,'$.version')=1
      AND json_extract(continuation,'$.stage')='model' AND json_type(continuation,'$.step')='text'
      AND json_type(continuation,'$.messages')='array' AND json_type(continuation,'$.wakeAt')='text'`).all() as { id: string; revision: number; wakeAt: string }[];
  }
  wakeTimed(taskId: string, revision: number) {
    return this.db.transaction(() => {
      const task = this.task(taskId), state = task?.continuation as { wakeAt?: string } | null | undefined;
      if (!state?.wakeAt || !Number.isFinite(Date.parse(state.wakeAt)) || Date.parse(state.wakeAt) > Date.now()) return false;
      return this.wake(taskId, revision);
    })();
  }
  /** Scheduling needs lifecycle fields, not retained model messages or timer history. */
  schedulingTasks() {
    const rows = this.db.prepare(`SELECT task_id AS id,parent_task_id AS parentId,intent,status,revision,
      CASE WHEN status='waiting' AND json_extract(continuation,'$.version')=1
        AND json_type(continuation,'$.step')='text' AND json_type(continuation,'$.messages')='array'
        AND json_extract(continuation,'$.stage') IN ('model','tools')
        THEN json_object('resources',json_extract(continuation,'$.resources'),
          'children',json_extract(continuation,'$.children'),'joinChildren',json_extract(continuation,'$.joinChildren'))
        ELSE '{}' END AS waiting
      FROM task`).all() as (Pick<Task, 'id' | 'parentId' | 'intent' | 'status' | 'revision'> & { waiting: string })[];
    return rows.map(({ waiting, ...task }) => {
      const flags = JSON.parse(waiting);
      return { ...task, resources: Boolean(flags.resources), children: Boolean(flags.children), joinChildren: Boolean(flags.joinChildren) };
    });
  }
  children(taskId: string) {
    this.requireTask(taskId);
    return (this.db.prepare('SELECT task_id AS id FROM task WHERE parent_task_id=? ORDER BY created_at DESC,task_id DESC').all(taskId) as { id: string }[]).map(({ id }) => {
      const task = this.requireTask(id), continuation = task.continuation as { result?: unknown; blocked?: boolean; children?: boolean; resources?: boolean } | null;
      return { id, goal: task.goal, revision: task.revision, intent: task.intent, status: task.status, waitReason: task.waitReason,
        needsAttention: terminal(task) && task.status !== 'completed' || task.intent !== 'run' || task.status === 'waiting' && !continuation?.children && !continuation?.resources,
        result: terminal(task) ? continuation?.result ?? null : null };
    });
  }
  coordinate(claim: TaskClaim, attemptId: string) {
    return this.db.transaction(() => {
      const attempt = this.attempt(attemptId);
      if (!attempt || attempt.taskId !== claim.taskId || !['delegate_task', 'steer_child_task', 'inspect_child_tasks', 'await_child_tasks', 'inspect_task_coordination', 'send_task_message'].includes(attempt.adapter)) return conflict('Unknown coordination operation.');
      if (attempt.outcome !== 'pending') return attempt;
      validateDelegation(attempt.adapter, attempt.request);
      this.markSent(claim, attemptId);
      const task = this.current(claim);
      let result: unknown;
      if (attempt.adapter === 'delegate_task') {
        this.requireDelegation(task.id);
        const request = attempt.request as { goal: string; dependencies?: string[] };
        for (const id of request.dependencies ?? []) if (this.requireTask(id).parentId !== task.id) invalid('A delegated dependency must be a direct child of this task.');
        const child = this.apply({ kind: 'start', commandId: attempt.id, taskId: randomUUID(), goal: request.goal, model: task.model,
          parent: { id: task.id, revision: task.revision }, ...(task.sourceCommandId ? { sourceCommandId: task.sourceCommandId } : {}), dependencies: request.dependencies })[0]!;
        result = { taskId: child.id, goal: child.goal, status: child.status, revision: child.revision };
      } else if (attempt.adapter === 'steer_child_task') {
        const request = attempt.request as { taskId: string; revision: number; goal: string }, child = this.requireTask(request.taskId);
        if (child.parentId !== task.id) invalid('Only direct child work can be steered here.');
        const revision = this.rebaseProgress(child.id, request.revision);
        const changed = this.apply({ kind: 'steer', commandId: attempt.id, taskId: child.id, revision, goal: request.goal })[0]!;
        result = { taskId: changed.id, goal: changed.goal, revision: changed.revision, status: changed.status };
      } else if (attempt.adapter === 'inspect_task_coordination') result = this.coordination(task.id, (attempt.request as { after?: number }).after);
      else if (attempt.adapter === 'send_task_message') {
        const request = attempt.request as { taskId: string; revision: number; parentRevision: number; message: string };
        const target = this.requireTask(request.taskId);
        const parent = this.requireTask(target.parentId === task.id ? task.id : task.parentId ?? task.id);
        const relatedRoot = !task.parentId && !target.parentId && this.relatedOwnerRoots(task).some(item => item.id === target.id);
        if (target.id === task.id || !relatedRoot && target.id !== parent.id && target.parentId !== parent.id) invalid('Only this parent task family or explicitly related owner work can receive coordination messages.');
        if (parent.intent !== 'run' || terminal(parent) || target.intent !== 'run' || terminal(target)) conflict('The parent or recipient is stopped, paused, or complete.');
        this.rebaseProgress(parent.id, request.parentRevision); this.rebaseProgress(target.id, request.revision);
        const recent = this.db.prepare(`SELECT count(*) AS n FROM operation o JOIN operation_attempt a USING(operation_id)
          WHERE o.task_id=? AND o.adapter='send_task_message' AND a.outcome='succeeded' AND a.ended_at>?`).get(task.id, new Date(Date.now() - 60_000).toISOString()) as { n: number };
        if (recent.n >= 20) conflict('Wait before sending more coordination messages. Use one concise update instead of a reply loop.');
        result = { parentId: parent.id, fromTaskId: task.id, fromRevision: task.revision, toTaskId: target.id, toRevision: target.revision,
          message: request.message, sentAt: new Date().toISOString() };
      } else result = { children: this.children(task.id) };
      return this.observe({ id: randomUUID(), attemptId, outcome: 'succeeded', released: true, result });
    })();
  }
  childArtifact(parentId: string, childId: string, path: string, hash: string) {
    const child = this.requireTask(childId);
    if (child.parentId !== parentId || child.status !== 'completed') conflict('This artifact is not from a completed direct child.');
    const state = child.continuation as { result?: { files?: { path: string; hash: string; bytes: number }[] } } | null;
    const artifact = state?.result?.files?.find(file => file.path === path && file.hash === hash);
    if (!artifact) return conflict('The child did not deliver this artifact revision.');
    return artifact;
  }
  validateOwnerCoordination(peers: { taskId: string; revision: number }[]) {
    for (const peer of peers) {
      const task = this.requireTask(peer.taskId);
      if (task.parentId || task.purpose !== 'owner' || task.intent !== 'run' || terminal(task) ||
        this.db.prepare('SELECT 1 FROM erased_task WHERE task_id=?').get(task.id)) invalid('Coordination requires active owner root work. Omit completed, failed, stopped, paused, child or erased tasks from coordinateWith. Inspect their retained evidence separately; do not resume them to establish a link.');
      if (peer.revision > task.revision) conflict('The coordination target revision was not observed.');
      this.rebaseProgress(task.id, peer.revision);
    }
  }
  private relatedOwnerRoots(parent: Task) {
    if (parent.parentId || parent.purpose !== 'owner') return [];
    // Links come from committed current-owner interpretations or explicit root
    // goal references. Child goals and peer messages cannot widen their family.
    const linked = new Set((this.db.prepare(`SELECT CASE WHEN origin.task_id=? THEN json_extract(peer.value,'$.taskId') ELSE origin.task_id END AS id
        FROM interpretation_consequence c JOIN interpretation_attempt a ON a.attempt_id=c.attempt_id
          JOIN task origin ON origin.task_id=c.task_id
          JOIN json_each(c.value,'$.coordinateWith') peer
          JOIN knowledge_revision source ON source.revision_id=c.source_revision_id
        WHERE a.status='committed' AND json_extract(c.value,'$.kind')='start'
          AND origin.parent_task_id IS NULL AND origin.purpose='owner' AND origin.source_command_id=a.command_id
          AND NOT EXISTS(SELECT 1 FROM erased_task e WHERE e.task_id=origin.task_id)
          AND NOT EXISTS(SELECT 1 FROM knowledge_erasure e WHERE e.record_id=source.record_id)
          AND (origin.task_id=? OR json_extract(peer.value,'$.taskId')=?)`).all(parent.id, parent.id, parent.id) as { id: string }[]).map(row => row.id));
    const references = (goal: string) => new Set((goal.match(/\b[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\b/gi) ?? []).map(id => id.toLowerCase()));
    const selected = references(parent.goal);
    return (this.db.prepare(`SELECT task_id AS id FROM task WHERE parent_task_id IS NULL AND purpose='owner' AND task_id<>?
      AND intent<>'stop' AND (instr(lower(goal),lower(?))>0 OR instr(lower(?),lower(task_id))>0 OR task_id IN (SELECT value FROM json_each(?)))
      AND NOT EXISTS(SELECT 1 FROM erased_task e WHERE e.task_id=task.task_id)
      ORDER BY created_at DESC,task_id DESC LIMIT 20`).all(parent.id, parent.id, parent.goal, JSON.stringify([...linked])) as { id: string }[]).map(row => this.requireTask(row.id))
      .filter(task => linked.has(task.id) || selected.has(task.id.toLowerCase()) || references(task.goal).has(parent.id.toLowerCase()));
  }
  coordination(taskId: string, after = 0, includeTasks = true) {
    if (!Number.isSafeInteger(after) || after < 0) invalid('Invalid coordination cursor.');
    const task = this.requireTask(taskId), parent = this.requireTask(task.parentId ?? task.id);
    if (this.db.prepare('SELECT 1 FROM erased_task WHERE task_id IN (?,?)').get(task.id, parent.id)) conflict('This task used deleted context.');
    const rows = this.db.prepare(`SELECT v.rowid AS cursor,a.result FROM operation o JOIN operation_attempt a USING(operation_id) JOIN operation_observation v USING(attempt_id)
      WHERE o.adapter='send_task_message' AND a.outcome='succeeded' AND a.released=1 AND json_extract(v.value,'$.outcome')='succeeded' AND v.rowid>?
      AND (json_extract(a.result,'$.parentId')=? AND ?=? OR json_extract(a.result,'$.toTaskId')=?)
      ORDER BY v.rowid LIMIT 11`).all(after, parent.id, task.id, parent.id, task.id) as { cursor: number; result: string }[];
    const children = (this.db.prepare('SELECT task_id AS id FROM task WHERE parent_task_id=? ORDER BY created_at DESC,task_id DESC LIMIT 99').all(parent.id) as { id: string }[]).map(row => this.requireTask(row.id));
    const related = includeTasks ? this.relatedOwnerRoots(parent) : [];
    const messages = rows.slice(0, 10).map(row => ({ cursor: row.cursor, ...JSON.parse(row.result) }));
    // Keep evidence dependencies after context compaction removes the original message IDs.
    this.db.transaction(() => {
      const remember = this.db.prepare('INSERT OR IGNORE INTO task_context_dependency(task_id,source_task_id) VALUES(?,?)');
      for (const source of new Set<string>([...messages.map(message => message.fromTaskId),
        ...(includeTasks ? [parent, ...children, ...related].map(item => item.id) : [])])) {
        if (source !== task.id) remember.run(task.id, source);
      }
    })();
    return { parent: { id: parent.id, revision: parent.revision, intent: parent.intent, status: parent.status },
      tasks: [parent, ...children, ...related].map(item => {
        const result = item.status === 'completed' ? (item.continuation as { result?: { summary?: string; files?: { path: string; hash: string; bytes: number }[] } } | null)?.result : undefined;
        return { id: item.id, goal: item.goal.slice(0, 500), revision: item.revision, status: item.status, intent: item.intent,
          ...(related.some(other => other.id === item.id) ? { progress: this.progress(item.id).slice(0, 2).map(entry => ({ ...entry, text: entry.text.slice(0, 500) })) } : {}),
          ...(result ? { result: { summary: result.summary?.slice(0, 500), files: result.files?.slice(0, 10) ?? [], additionalFiles: Math.max(0, (result.files?.length ?? 0) - 10) } } : {}) };
      }),
      messages, nextCursor: rows.length > 10 ? rows[9]!.cursor : null };
  }
  relatedArtifact(taskId: string, sourceId: string, revision: number, path: string, hash: string, bytes: number) {
    const task = this.requireTask(taskId), source = this.requireTask(sourceId);
    if (source.id === task.id || source.parentId !== task.id && (!task.parentId || source.parentId !== task.parentId)) conflict('Only a direct child or sibling can deliver this artifact.');
    const parent = this.requireTask(source.parentId!);
    if (task.intent !== 'run' || parent.intent !== 'run' || terminal(parent) || source.status !== 'completed' || source.revision !== revision ||
      this.db.prepare('SELECT 1 FROM erased_task WHERE task_id IN (?,?,?)').get(task.id, source.id, parent.id)) conflict('The delivered artifact or parent task has changed.');
    const state = source.continuation as { result?: { files?: { path: string; hash: string; bytes: number }[] } } | null;
    const reference = state?.result?.files?.find(file => file.path === path && file.hash === hash && file.bytes === bytes);
    if (!reference) conflict('The related task did not deliver this artifact revision.');
    return reference!;
  }
  waitForChildResults(claim: TaskClaim, continuation: unknown) {
    return this.db.transaction(() => {
      const task = this.current(claim), children = this.children(task.id);
      if (!children.length || children.some(child => child.needsAttention) || children.every(child => child.status === 'completed')) return false;
      this.change(task, 'task.child-wait', { status: 'waiting', generation: null, continuation, waitReason: 'Waiting for child results.' }); return true;
    })();
  }
  events(after: number): TaskEvent[] {
    if (!Number.isSafeInteger(after) || after < 0) invalid('Invalid event cursor.');
    return (this.db.prepare('SELECT sequence,event_id AS id,kind,value,committed_at AS at FROM task_transition WHERE sequence>? ORDER BY sequence LIMIT 100').all(after) as { sequence: number; id: string; kind: string; value: string; at: string }[])
      .map(({ value, ...event }) => ({ ...event, task: JSON.parse(value) as Task }));
  }
  acknowledge(sequence: number) {
    if (!Number.isSafeInteger(sequence) || sequence < 0) invalid('Invalid event cursor.');
    this.db.prepare("UPDATE pending_delivery SET acknowledged=1 WHERE acknowledged=0 AND destination='desktop' AND event_sequence<=?").run(sequence);
  }
  hold(commandId: string, taskId: string, revision: number) {
    return this.db.transaction(() => {
      const task = this.requireTask(taskId);
      if (terminal(task)) conflict('A correction cannot reopen terminal work.');
      if (task.revision !== revision) conflict('The hold targets an old task revision.');
      if (this.db.prepare('SELECT 1 FROM control_hold WHERE command_id=? AND task_id=?').get(commandId, taskId)) return task;
      this.db.prepare('INSERT INTO control_hold VALUES(?,?)').run(commandId, taskId);
      return this.change(task, 'task.held', { generation: null, status: 'waiting', waitReason: 'Considering new steering.' });
    })();
  }
  releaseHold(commandId: string, taskId: string) {
    return this.db.transaction(() => {
      if (!this.db.prepare('DELETE FROM control_hold WHERE command_id=? AND task_id=?').run(commandId, taskId).changes) return this.requireTask(taskId);
      return this.settle(this.requireTask(taskId));
    })();
  }
  claim(excluded: string[] = []): TaskClaim | undefined {
    return this.db.transaction(() => {
      const candidate = this.db.prepare(`SELECT t.task_id AS id FROM task t WHERE t.intent='run' AND t.status='ready' AND t.worker_generation IS NULL
        AND t.task_id NOT IN (SELECT value FROM json_each(?))
        AND NOT EXISTS(SELECT 1 FROM control_hold h WHERE h.task_id=t.task_id)
        AND NOT EXISTS(WITH RECURSIVE ancestors(id,parent,intent,status) AS (
          SELECT p.task_id,p.parent_task_id,p.intent,p.status FROM task p WHERE p.task_id=t.parent_task_id
          UNION ALL SELECT p.task_id,p.parent_task_id,p.intent,p.status FROM task p JOIN ancestors a ON p.task_id=a.parent
        ) SELECT 1 FROM ancestors WHERE intent<>'run' OR status IN ('completed','failed','stopped'))
        AND NOT (coalesce(t.wait_reason,'')='${completionInputWaitReason}' AND ${pendingCompletionInputSql})
        AND NOT EXISTS(SELECT 1 FROM task_dependency d JOIN task p ON p.task_id=d.prerequisite_id WHERE d.task_id=t.task_id AND p.status<>'completed')
        AND NOT EXISTS(SELECT 1 FROM operation o JOIN operation_attempt a USING(operation_id) WHERE o.task_id=t.task_id
          AND (a.released=0 OR a.outcome IN ('pending','uncertain')) AND NOT (${liveProcessEffectSql}))
        AND (t.purpose='owner' OR (NOT EXISTS(SELECT 1 FROM task p WHERE p.purpose='owner' AND p.intent='run' AND p.status IN ('ready','running','recovering'))
          AND NOT EXISTS(SELECT 1 FROM input_command WHERE handling IN ('pending','interpreting'))
          AND NOT EXISTS(SELECT 1 FROM (SELECT received_at FROM input_command ORDER BY rowid DESC LIMIT 1) i,memory_review_policy r WHERE julianday(i.received_at)+json_extract(r.settings,'$.idleSeconds')/86400.0>julianday('now'))))
        ORDER BY CASE t.purpose WHEN 'owner' THEN 0 ELSE 1 END,t.updated_at,t.created_at,t.task_id LIMIT 1`).get(JSON.stringify(excluded)) as { id: string } | undefined;
      if (!candidate) return undefined;
      const task = this.change(this.requireTask(candidate.id), 'task.claimed', { status: 'running', generation: randomUUID(), waitReason: null });
      return { taskId: task.id, revision: task.revision, generation: task.generation! };
    })();
  }
  private claimedTask(claim: TaskClaim) {
    const task = this.task(claim.taskId);
    return task?.intent === 'run' && task.status === 'running' && task.revision === claim.revision && task.generation === claim.generation &&
      !this.db.prepare('SELECT 1 FROM control_hold WHERE task_id=?').get(task.id) && !this.blockedAncestor(task.id) ? task : undefined;
  }
  claimValid(claim: TaskClaim) { return Boolean(this.claimedTask(claim)); }
  private current(claim: TaskClaim) {
    return this.claimedTask(claim) ?? conflict('The task claim is stopped, held, or superseded by an ancestor control.');
  }
  attempt(id: string): WorkAttempt | undefined {
    const row = this.db.prepare(`${attemptQuery} WHERE a.attempt_id=?`).get(id) as Omit<WorkAttempt, 'released' | 'request' | 'result'> & { released: number; request: string; result: string } | undefined;
    return row ? { ...row, request: JSON.parse(readContextJson(this.db, row.request)), result: JSON.parse(row.result), released: Boolean(row.released) } : undefined;
  }
  attempts(taskId: string): WorkAttempt[] {
    return (this.db.prepare('SELECT a.attempt_id AS id FROM operation_attempt a JOIN operation o USING(operation_id) WHERE o.task_id=? ORDER BY a.admitted_at,a.attempt_number').all(taskId) as { id: string }[]).map(row => this.attempt(row.id)!);
  }
  indexedPublicSources(taskId: string, requested: string[]): string[] {
    const rows=this.db.prepare(`SELECT a.result FROM operation_attempt a JOIN operation o USING(operation_id)
      WHERE o.task_id=? AND o.adapter='web_search' AND a.outcome='succeeded' ORDER BY a.admitted_at DESC LIMIT 256`).all(taskId) as {result:string}[];
    return indexedPublicDocuments(rows.map(row=>JSON.parse(row.result)),requested.slice(0,8));
  }
  allAttemptsReleased(taskId: string) {
    return !this.db.prepare(`SELECT 1 FROM operation_attempt a JOIN operation o USING(operation_id)
      WHERE o.task_id=? AND a.released=0 LIMIT 1`).get(taskId);
  }
  /** Admission needs live process leases, not completed model transcripts. */
  liveTaskEffects(taskId: string): WorkAttempt[] {
    return (this.db.prepare(`SELECT a.attempt_id AS id FROM operation_attempt a JOIN operation o USING(operation_id)
      WHERE o.task_id=? AND ${liveProcessEffectSql}`).all(taskId) as { id: string }[]).map(row => this.attempt(row.id)!);
  }
  hasActiveOperations(taskId: string) { return this.hasUnreleased(taskId); }
  /** Startup reconciles uncertain effects without reading successful model histories. */
  unsettledAttempts(adapters?: string[], unreleasedOnly = false): WorkAttempt[] {
    return (this.db.prepare(`SELECT a.attempt_id AS id FROM operation_attempt a JOIN operation o USING(operation_id)
      WHERE a.outcome IN ('pending','uncertain') AND (?=0 OR a.released=0)
      AND (? IS NULL OR o.adapter IN (SELECT value FROM json_each(?))) ORDER BY a.admitted_at,a.attempt_number`)
      .all(unreleasedOnly ? 1 : 0, adapters ? 1 : null, JSON.stringify(adapters ?? [])) as { id: string }[]).map(row => this.attempt(row.id)!);
  }
  discoveredTools(taskId: string) { this.requireTask(taskId); return discoveredToolNames(this.db, taskId); }
  discoverTools(claim: TaskClaim, attemptId: string, plugins: ToolFamily[] = []) {
    return this.db.transaction(() => {
      const task = this.current(claim), attempt = this.attempt(attemptId) ?? conflict('Unknown discovery attempt.');
      if (task.purpose === 'memory-review' || attempt.adapter !== 'discover_tools' || attempt.taskId !== task.id) invalid('Tool discovery is unavailable for this task.');
      if (attempt.outcome === 'succeeded' && attempt.released) return attempt;
      this.markSent(claim, attemptId);
      const eligible=registeredDeferredTools(plugins).filter(name=>name!=='delegate_task'||this.delegationAvailability(task.id).allowed);
      const result = resolveToolDiscovery(attempt.request, eligible, plugins);
      return this.observe({ id: randomUUID(), attemptId, outcome: 'succeeded', released: true, result });
    })();
  }
  history(taskId: string, query: HistoryQuery = {}) { this.requireTask(taskId); return readTaskHistory(this.db, taskId, query, id => this.attempt(id)); }
  thread(taskId: string, before?: number, watch?: string[]) { this.requireTask(taskId); return readTaskThread(this.db, taskId, before, watch); }
  threadEvidence(taskId: string, attemptId: string, query: import('../../../../packages/protocol/src/task-thread.ts').TaskThreadEvidenceQuery = {}) { this.requireTask(taskId); return readThreadEvidence(this.db, taskId, attemptId, query); }
  progress(taskId: string): import('../../../../packages/protocol/src/work.ts').TaskProgress {
    const task = this.requireTask(taskId);
    const rows = this.db.prepare(`SELECT o.adapter,a.outcome,a.admitted_at AS at,a.retry_at AS retryAt,a.released,a.sent_at AS sentAt,
        json_extract(o.request,'$."$adaPlugin".tool.progressLabel') AS pluginProgress,
        ${liveProcessEffectSql} AS liveShell,
        CASE WHEN o.adapter='model' THEN json_extract(a.result,'$.text') WHEN o.adapter='report_task_progress' THEN json_extract(o.request,'$.text') ELSE null END AS text
      FROM operation o JOIN operation_attempt a USING(operation_id)
      WHERE o.task_id=?
      AND a.attempt_number=(SELECT max(attempt_number) FROM operation_attempt WHERE operation_id=o.operation_id)
      AND (o.rowid IN (SELECT rowid FROM operation WHERE task_id=? ORDER BY rowid DESC LIMIT ?)
        OR (a.released=0 AND ((a.outcome='pending' AND a.sent_at IS NOT NULL) OR ${liveProcessEffectSql})))
      ORDER BY o.rowid DESC`).all(taskId, taskId, taskProgressPolicy.recentAttempts) as ProgressAttempt[];
    // Interim answers are retained messages, not transient recent-progress summaries.
    const messages = this.db.prepare(`SELECT a.admitted_at AS at,json_extract(o.request,'$.text') AS text
      FROM operation o JOIN operation_attempt a USING(operation_id)
      WHERE o.task_id=? AND o.adapter='report_task_progress' AND a.outcome='succeeded'
      ORDER BY o.rowid DESC LIMIT ?`).all(taskId, taskProgressPolicy.retainedMessages) as { at: string; text: string }[];
    return projectTaskProgress(task, rows, messages);
  }
  contextUsage(taskId: string) {
    return this.db.prepare(`SELECT coalesce(json_extract(o.request,'$."$adaContext".bytes'),length(CAST(o.request AS BLOB))) AS bytes,json_extract(a.result,'$.usage.inputTokens') AS tokens,
      json_extract(a.result,'$.usage.inputScope') AS scope
      FROM operation o JOIN operation_attempt a USING(operation_id) WHERE o.task_id=? AND o.adapter='model'
      AND json_extract(a.result,'$.usage.inputTokens')>0 ORDER BY o.rowid DESC,a.attempt_number DESC LIMIT 8`).all(taskId) as { bytes: number; tokens: number; scope: string | null }[];
  }
  operation(taskId: string, effectKey: string): WorkAttempt | undefined {
    const row = this.db.prepare('SELECT a.attempt_id AS id FROM operation o JOIN operation_attempt a USING(operation_id) WHERE o.task_id=? AND o.effect_key=? ORDER BY a.attempt_number DESC LIMIT 1').get(taskId, effectKey) as { id: string } | undefined;
    return row ? this.attempt(row.id) : undefined;
  }
  private conflictingResources(resources: Resource[]) {
    const existing = this.db.prepare('SELECT resource_id AS key,mode FROM resource_claim').all() as Resource[];
    return resources.some(resource => existing.some(other =>
      (resource.key === other.key || resource.key.startsWith(`${other.key}/`) || other.key.startsWith(`${resource.key}/`)) &&
      (resource.mode === 'write' || other.mode === 'write')));
  }
  waitForResources(claim: TaskClaim, continuation: unknown, resources: Resource[]) {
    return this.db.transaction(() => {
      const task = this.current(claim);
      // Register the waiter while the conflicting claims still exist, or let the caller retry admission.
      if (!this.conflictingResources(resources)) return false;
      this.change(task, 'task.resource-wait', { status: 'waiting', generation: null, continuation, waitReason: 'Waiting for another task to release local resources.' });
      return true;
    })();
  }
  waitForChildren(claim: TaskClaim, continuation: unknown) {
    return this.db.transaction(() => {
      const task = this.current(claim);
      if (!this.childCompletionState(task.id).blocked) return false;
      this.change(task, 'task.child-wait', { status: 'waiting', generation: null, continuation, waitReason: 'Waiting for child work.' });
      return true;
    })();
  }
  childCompletionState(taskId: string) {
    this.requireTask(taskId);
    const children=this.ownedDescendants(taskId);
    const blocked=children.some(child=>!terminal(child)||child.intent==='pause'||this.hasUnreleased(child.id)||Boolean(this.db.prepare('SELECT 1 FROM resource_claim r JOIN operation_attempt a ON a.attempt_id=r.attempt_id JOIN operation o USING(operation_id) WHERE o.task_id=? LIMIT 1').get(child.id)));
    return{blocked,requiresOwnedVerification:children.some(child=>child.status==='failed'||child.status==='stopped')};
  }
  private selectedReviewConfiguration() {
    const row = this.db.prepare('SELECT value FROM model_configuration WHERE singleton=1').get() as { value: string } | undefined;
    return row ? JSON.parse(row.value) as ModelConfiguration : undefined;
  }
  private latestReviewModel(taskId: string): ModelAttempt | undefined {
    const row = this.db.prepare("SELECT a.result FROM operation o JOIN operation_attempt a USING(operation_id) WHERE o.task_id=? AND o.adapter='model' AND a.result IS NOT NULL ORDER BY a.rowid DESC LIMIT 1").get(taskId) as { result: string } | undefined;
    return row ? JSON.parse(row.result) as ModelAttempt : undefined;
  }
  private requireReviewSelection(task: Task) {
    if (task.purpose !== 'memory-review') return;
    const selected = this.selectedReviewConfiguration();
    if (selected && reviewRouteChanged(task, reviewRouteBinding(selected.selected, selected.local), this.latestReviewModel(task.id))) conflict('The selected model changed before this review action could start.');
  }
  retry(claim: TaskClaim, previousId: string, attemptId: string) {
    if (!uuid(attemptId)) invalid('Invalid retry identity.');
    return this.db.transaction(() => {
      this.requireReviewSelection(this.current(claim));
      const previous = this.attempt(previousId) ?? conflict('Unknown previous attempt.');
      const existing = this.attempt(attemptId);
      if (existing) {
        if (existing.operationId !== previous.operationId) conflict('That retry identity belongs to different work.');
        return { attempt: existing, created: false };
      }
      const budget = this.reviewBudget(claim.taskId);
      if (budget && budget.used >= budget.limit) invalid('This automatic review reached its batch call limit.');
      if (previous.taskId !== claim.taskId || previous.generation !== claim.generation || previous.taskRevision !== claim.revision || previous.adapter !== 'model' ||
        previous.outcome !== 'failed' || !previous.released || !previous.retryAt || Date.parse(previous.retryAt) > Date.now()) conflict('This attempt is not eligible for an automatic retry.');
      const latest = this.db.prepare('SELECT max(attempt_number) AS n FROM operation_attempt WHERE operation_id=?').get(previous.operationId) as { n: number };
      if (latest.n !== previous.number) conflict('This attempt already has a retry.');
      this.db.prepare("INSERT INTO operation_attempt(attempt_id,operation_id,attempt_number,outcome,admitted_at) VALUES(?,?,?,'pending',?)")
        .run(attemptId, previous.operationId, previous.number + 1, new Date().toISOString());
      return { attempt: this.attempt(attemptId)!, created: true };
    })();
  }
  admit(claim: TaskClaim, operation: OperationRequest, attemptId: string): { attempt: WorkAttempt; created: boolean } {
    if (this.requireTask(claim.taskId).purpose === 'memory-review' && !memoryReviewAdapters.has(operation.adapter)) invalid('Automatic memory review cannot perform that action.');
    if (!uuid(operation.id) || !uuid(attemptId) || !operation.effectKey || !operation.adapter || !Array.isArray(operation.resources)) invalid('Invalid operation identity.');
    const resources = [...operation.resources].sort((a, b) => a.key.localeCompare(b.key));
    if (new Set(resources.map(resource => resource.key)).size !== resources.length || resources.some(resource => !resource.key || !['read', 'write'].includes(resource.mode))) invalid('Invalid resource claims.');
    return this.db.transaction(() => {
      const hash = fingerprint({ ...operation, resources, claim });
      const prior = this.db.prepare('SELECT fingerprint FROM operation WHERE operation_id=?').get(operation.id) as { fingerprint: string } | undefined;
      if (prior && prior.fingerprint !== hash) conflict('The operation identity has different input.');
      const previous = this.attempt(attemptId);
      if (previous) {
        if (previous.operationId !== operation.id) conflict('The attempt identity belongs to another operation.');
        return { attempt: previous, created: false };
      }
      this.requireReviewSelection(this.current(claim));
      // Retrying belongs to the coordinator. This admission never invents a replacement attempt.
      if(operation.adapter==='delegate_task')this.requireDelegation(claim.taskId);
      const budget = this.reviewBudget(claim.taskId);
      if (operation.adapter === 'model' && budget && budget.used >= budget.limit) invalid('This automatic review reached its batch call limit.');
      if (prior) conflict('This operation already has an attempt. Reconcile it before retry admission.');
      if (this.conflictingResources(resources)) throw new CommandError('resource_conflict', 'A worker still owns a conflicting resource.');
      if (operation.activationId) this.checkContext(claim.taskId, operation.activationId);
      const request = JSON.stringify(operation.request);
      this.db.prepare('INSERT INTO operation VALUES(?,?,?,?,?,?,?,?,?)').run(operation.id, claim.taskId, claim.revision, claim.generation, operation.effectKey, operation.adapter,
        operation.adapter === 'model' ? storeContextJson(this.db, 'operation', operation.id, request) : request, hash, operation.activationId ?? null);
      this.db.prepare("INSERT INTO operation_attempt(attempt_id,operation_id,attempt_number,outcome,admitted_at) VALUES(?,?,1,'pending',?)").run(attemptId, operation.id, new Date().toISOString());
      for (const resource of resources) this.db.prepare("INSERT INTO resource_claim VALUES(?,?,?,'owned')").run(resource.key, attemptId, resource.mode);
      return { attempt: this.attempt(attemptId)!, created: true };
    })();
  }
  markSent(claim: TaskClaim, attemptId: string) {
    return this.db.transaction(() => {
      this.requireReviewSelection(this.current(claim));
      const attempt = this.attempt(attemptId) ?? conflict('Unknown attempt.');
      if (attempt.taskId !== claim.taskId || attempt.taskRevision !== claim.revision || attempt.generation !== claim.generation || attempt.outcome !== 'pending') conflict('The attempt does not belong to this claim.');
      const operation = this.db.prepare('SELECT activation_id AS id FROM operation WHERE operation_id=?').get(attempt.operationId) as { id: string | null };
      if (operation.id) this.checkContext(claim.taskId, operation.id);
      this.db.prepare('UPDATE operation_attempt SET sent_at=coalesce(sent_at,?) WHERE attempt_id=?').run(new Date().toISOString(), attemptId);
      return this.attempt(attemptId)!;
    })();
  }
  recordScreenInput(taskId: string, attemptId: string, captureAttemptId: string) {
    return this.db.transaction(() => {
      const attempt = this.attempt(attemptId) ?? conflict('Unknown screen attempt.');
      if (!uuid(captureAttemptId) || attempt.taskId !== taskId || attempt.adapter !== 'screen_act' || !attempt.sentAt || attempt.outcome !== 'pending') conflict('Invalid screen acceptance receipt.');
      const receipt = { accepted: true, effectMayHaveOccurred: true, goalVerified: false, capture: { status: 'pending', attemptId: captureAttemptId } };
      if (attempt.result && fingerprint(attempt.result) !== fingerprint(receipt)) conflict('An accepted input receipt cannot change.');
      // Retain the delivered input before starting the separate, read-only capture job.
      this.db.prepare('UPDATE operation_attempt SET result=? WHERE attempt_id=?').run(JSON.stringify(receipt), attemptId);
      return this.attempt(attemptId)!;
    })();
  }
  authorizeExternalImport(claim: TaskClaim, attemptId: string, watermark?: number) {
    return this.db.transaction(() => {
      this.requireReviewSelection(this.current(claim));
      const attempt = this.attempt(attemptId) ?? conflict('Unknown import attempt.');
      if (attempt.adapter !== 'import_external_thread' || attempt.taskId !== claim.taskId || attempt.taskRevision !== claim.revision ||
          attempt.generation !== claim.generation || attempt.outcome !== 'pending') conflict('This import no longer owns the task.');
      const sequence = (this.db.prepare('SELECT coalesce(max(sequence),0) AS n FROM memory_change').get() as { n: number }).n;
      if (watermark === undefined) { this.markSent(claim, attemptId); return sequence; }
      if (!attempt.sentAt || !Number.isSafeInteger(watermark) || watermark < 0 || watermark > sequence) invalid('Invalid import dispatch watermark.');
      if (this.db.prepare('SELECT 1 FROM memory_change WHERE sequence>? AND cause_id<>? LIMIT 1').get(watermark, attemptId)) {
        throw new CommandError('context_stale', 'Knowledge changed outside this import. Review it before importing more messages.');
      }
      return watermark;
    })();
  }
  observe(observation: AttemptObservation) {
    if (this.db.prepare('SELECT 1 FROM operation_attempt a JOIN operation o USING(operation_id) JOIN erased_task e USING(task_id) WHERE a.attempt_id=?').get(observation.attemptId)) observation = { ...observation, result: { erased: true } };
    if (!uuid(observation.id) || !['succeeded', 'failed', 'cancelled', 'uncertain'].includes(observation.outcome) || typeof observation.released !== 'boolean') invalid('Invalid attempt observation.');
    if (observation.retryAt && (observation.outcome !== 'failed' || !observation.released || !Number.isFinite(Date.parse(observation.retryAt)))) invalid('Invalid retry schedule.');
    return this.db.transaction(() => {
      const admitted = this.attempt(observation.attemptId);
      const request = admitted?.adapter === 'model' ? admitted.request as { nativePublicWeb?: import('../../../../packages/protocol/src/models.ts').NativePublicWebGrant } : undefined;
      if (admitted && request?.nativePublicWeb && observation.result && typeof observation.result === 'object') {
        const result = observation.result as ModelAttempt, grant = request.nativePublicWeb;
        let current = false;
        try {
          this.current({ taskId: admitted.taskId, revision: admitted.taskRevision, generation: admitted.generation });
          this.checkContext(admitted.taskId, grant.activationId);
          current = grant.taskId === admitted.taskId && grant.operationId === admitted.operationId &&
            grant.taskRevision === admitted.taskRevision && grant.generation === admitted.generation &&
            (!result.nativePublicWeb || isDeepStrictEqual(result.nativePublicWeb.grant, grant));
        } catch { /* A released attempt still records accounting after Stop or context invalidation. */ }
        if (!current) {
          observation = { ...observation, retryAt: undefined, outcome: observation.released ? 'cancelled' : 'uncertain', result: {
            id: result.id, model: result.model, startedAt: result.startedAt, endedAt: result.endedAt, usage: result.usage,
            status: 'interrupted', text: '', error: 'The admitted native web context changed before publication.',
            ...(result.failure?.code === 'codex_release_uncertain' ? { failure: result.failure } : {}),
            ...(result.nativeRelease ? { nativeRelease: result.nativeRelease } : {}),
          } };
        }
      }
      const hash = fingerprint(observation);
      const prior = this.db.prepare('SELECT fingerprint FROM operation_observation WHERE observation_id=?').get(observation.id) as { fingerprint: string } | undefined;
      if (prior) {
        if (prior.fingerprint !== hash) conflict('An observation identity cannot change its meaning.');
        return this.attempt(observation.attemptId)!;
      }
      const attempt = this.attempt(observation.attemptId) ?? conflict('Unknown attempt.');
      if (attempt.released && !observation.released) conflict('Released ownership cannot become active again.');
      if (!['pending', 'uncertain'].includes(attempt.outcome) && !liveProcessEffect(attempt) && observation.outcome !== attempt.outcome) conflict('A final outcome cannot be silently rewritten.');
      const now = new Date().toISOString();
      this.db.prepare('INSERT INTO operation_observation VALUES(?,?,?,?,?)').run(observation.id, attempt.id, hash, JSON.stringify(observation), now);
      this.db.prepare('UPDATE operation_attempt SET outcome=?,ended_at=?,released=?,result=?,retry_at=? WHERE attempt_id=?')
        .run(observation.outcome, now, Number(observation.released), JSON.stringify(observation.result), observation.retryAt ?? null, attempt.id);
      if (observation.released) this.db.prepare('DELETE FROM resource_claim WHERE attempt_id=?').run(attempt.id);
      this.settle(this.requireTask(attempt.taskId));
      return this.attempt(attempt.id)!;
    })();
  }
  private settle(task: Task) {
    const unsettled = task.intent === 'stop' ? this.hasCleanupPending(task.id) : this.hasUnreleased(task.id);
    if (task.generation || terminal(task) || unsettled || this.db.prepare('SELECT 1 FROM control_hold WHERE task_id=?').get(task.id)) return task;
    const status = task.intent === 'stop' ? 'stopped' : task.intent === 'pause' ? 'waiting' : 'ready';
    if (task.status === status) return task;
    return this.change(task, 'task.settled', { status, waitReason: task.intent === 'pause' ? 'Paused.' : null });
  }
  advance(claim: TaskClaim, status: 'ready' | 'completed' | 'failed' | 'waiting', continuation: unknown, reason: string | null) {
    if (!['ready', 'completed', 'failed', 'waiting'].includes(status)) invalid('Invalid task continuation.');
    return this.db.transaction(() => {
      const task = this.current(claim);
      if (this.hasUnreleased(task.id, status === 'ready' || status === 'waiting') || this.db.prepare(`SELECT 1 FROM operation_attempt a
        JOIN operation o USING(operation_id) WHERE o.task_id=? AND o.task_revision=? AND a.outcome IN ('pending','uncertain') LIMIT 1`).get(task.id, task.revision)) conflict('Resolve all operations before advancing the task.');
      if (status === 'completed' && this.childCompletionState(task.id).blocked) conflict('Resolve active, paused or unreleased child work before completing its parent.');
      if (['completed', 'failed'].includes(status) && hasPendingCompletionInput(this.db, task)) {
        return this.change(task, 'task.advanced', { status: 'ready', continuation: deferredCompletion(continuation), generation: null,
          waitReason: completionInputWaitReason });
      }
      const advanced = this.change(task, 'task.advanced', { status, continuation, generation: null, waitReason: reason });
      if (status === 'completed' || status === 'failed') this.observeTerminal(advanced);
      return advanced;
    })();
  }
  wake(taskId: string, revision: number) {
    return this.db.transaction(() => {
      const task = this.requireTask(taskId);
      if (task.revision !== revision || task.intent !== 'run' || task.status !== 'waiting' || this.hasUnreleased(task.id, true) ||
        this.db.prepare('SELECT 1 FROM control_hold WHERE task_id=?').get(task.id)) return false;
      this.change(task, 'task.woken', { status: 'ready', waitReason: null }); return true;
    })();
  }
  abandon(claim: TaskClaim) {
    return this.db.transaction(() => {
      const task = this.requireTask(claim.taskId);
      if (task.revision !== claim.revision || task.generation !== claim.generation) return;
      this.change(task, 'task.worker-ended', { generation: null,
        status: this.hasUnreleased(task.id) ? 'recovering' : 'ready', waitReason: this.hasUnreleased(task.id) ? 'Reconciling previous execution.' : null });
    })();
  }
  recover() {
    this.db.transaction(() => {
      this.db.prepare(`UPDATE operation_attempt SET outcome='uncertain' WHERE attempt_id IN
        (SELECT a.attempt_id FROM operation_attempt a JOIN operation o USING(operation_id) WHERE ${liveProcessEffectSql})`).run();
      this.db.prepare("UPDATE operation_attempt SET outcome='uncertain' WHERE outcome='pending'").run();
      this.db.prepare("UPDATE resource_claim SET state='reconciling'").run();
      for (const { id } of this.db.prepare("SELECT task_id AS id FROM task WHERE status NOT IN ('completed','failed','stopped')").all() as { id: string }[]) {
        const task = this.requireTask(id);
        const unsettled = task.intent === 'stop' ? this.hasCleanupPending(task.id) : this.hasUnreleased(task.id);
        if (unsettled) this.change(task, 'task.recovery', { generation: null, status: 'recovering', waitReason: 'Reconciling previous execution.' });
        else if (task.generation || task.intent === 'stop' && task.status === 'recovering') this.change(task, 'task.recovery', { generation: null, status: task.intent === 'run' ? 'ready' : task.intent === 'stop' ? 'stopped' : 'waiting', waitReason: null });
      }
    })();
  }
  recoverRateLimits() {
    return this.db.transaction(() => {
      let recovered = 0;
      for (const { id } of this.db.prepare("SELECT task_id AS id FROM task WHERE intent='run' AND status='waiting' AND worker_generation IS NULL").all() as { id: string }[]) {
        const task = this.requireTask(id);
        const state = task.continuation as { stage?: string; step?: string; blocked?: boolean; ownerQuestion?: string } | null;
        if (task.intent !== 'run' || task.status !== 'waiting' || task.generation || state?.stage !== 'model' || !state.blocked || !state.step ||
          state.ownerQuestion || this.hasUnreleased(task.id) || this.db.prepare('SELECT 1 FROM control_hold WHERE task_id=?').get(task.id)) continue;
        const attempt = this.operation(task.id, `model:${state.step}`), result = attempt?.result as ModelAttempt | null;
        if (!attempt || attempt.adapter !== 'model' || attempt.outcome !== 'failed' || !result ||
          result.failure?.code !== 'rate_limited' && !codexQuotaExhausted(result) && !((unclassifiedConnectionFailure(result) || restartedInference(result)) && task.waitReason === result.error)) continue;
        const retryAt = attempt.retryAt ?? new Date(Math.max(Date.now(), Date.parse(result.endedAt ?? result.startedAt) + modelRetryDelay(result.failure, 500))).toISOString();
        this.db.prepare('UPDATE operation_attempt SET retry_at=? WHERE attempt_id=?').run(retryAt, attempt.id);
        this.change(task, 'task.availability-recovered', { status: 'ready', waitReason: null, continuation: { ...state, blocked: false } });
        recovered++;
      }
      return recovered;
    })();
  }
}
