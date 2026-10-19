import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { Handling } from '../../../../packages/protocol/src/interpretation.ts';
import type { ChatMessage, ToolSchema } from '../models/request.ts';
import type { WorkStore } from '../work/store.ts';
import type { InterpretationJob, FollowThroughJob, FollowThroughHandling } from './store.ts';
import { followThroughPolicy } from './follow-through-policy.ts';
import { followThroughChain } from './follow-through-chain.ts';
import { taskAnswerText } from '../../../../packages/protocol/src/conversation-visibility.ts';

type Conversation = {
  get(id: string): Handling | undefined; snapshot(): Handling[]; next(): unknown; holds(): unknown[];
  change(id: string, patch: Partial<Handling>): Handling;
};
const sourceQuery = `SELECT c.command_id AS commandId,c.received_at AS receivedAt,p.inline_text AS content
  FROM input_command c JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
  JOIN payload p ON p.payload_id=r.content_payload_id`;

/** Revision-fenced conversation answers and continuations share the original owner source. */
export class FollowThroughStore {
  constructor(private readonly db: Database.Database, private readonly work: WorkStore, private readonly conversation: Conversation) {}
  private current(job: FollowThroughJob) {
    const handling = this.conversation.get(job.commandId) as FollowThroughHandling | undefined;
    const saved = handling?.followThrough?.[job.taskId];
    const task = this.work.task(job.taskId);
    const watermark = (this.db.prepare("SELECT coalesce(max(sequence),0) AS n FROM client_event WHERE kind='input.accepted'").get() as { n: number }).n;
    const source = this.db.prepare(`${sourceQuery} WHERE c.command_id=? AND p.deleted_at IS NULL`).get(job.commandId) as InterpretationJob | undefined;
    if (!handling || handling.deleted || handling.stopped || handling.status !== 'handled' || saved?.committed || !source ||
        this.conversation.next() || this.conversation.holds().length || !task || task.parentId || task.intent !== 'run' ||
        !['completed', 'failed'].includes(task.status) || taskAnswerText(task) !== undefined || task.revision !== job.taskRevision || watermark !== job.watermark || saved?.job.request.id !== job.request.id) return undefined;
    return { handling, saved, task, source };
  }
  continueFollowThrough(job: FollowThroughJob, messages: ChatMessage[], rejected = false): FollowThroughJob | undefined {
    return this.db.transaction(() => {
      const current = this.current(job); if (!current) return undefined;
      const next = { ...job, request: { ...job.request, id: randomUUID(), messages,
        semanticRepairs: rejected ? (job.request.semanticRepairs ?? 0) + 1 : 0 } };
      const handling: FollowThroughHandling = { ...current.handling, followThrough: { ...current.handling.followThrough,
        [job.taskId]: { ...current.saved, job: next } } };
      this.db.prepare('UPDATE input_handling SET value=? WHERE command_id=?').run(JSON.stringify(handling), job.commandId);
      return next;
    })();
  }
  requestFollowThroughContinuation(job: FollowThroughJob, request: { goal: string; reason: string }): boolean {
    return this.db.transaction(() => {
      const current = this.current(job); if (!current) return false;
      if (typeof request.goal !== 'string' || !request.goal.trim() || request.goal.length > followThroughPolicy.maximumContinuationGoalCharacters ||
          typeof request.reason !== 'string' || !request.reason.trim() || request.reason.length > followThroughPolicy.maximumContinuationReasonCharacters) {
        throw new CommandError('invalid_input', 'Describe the unfinished part of the original request and the observed reason it remains unfinished.');
      }
      const { task, handling } = current;
      const chain = followThroughChain(handling, task.id);
      if (chain.requests.some(previous => previous.goal === request.goal && previous.reason === request.reason)) {
        throw new CommandError('invalid_input', 'That continuation was already requested for this owner input. An unchanged blocker does not justify repeating it. Identify a new actionable step or explain the retained result to the owner.');
      }
      const originalGoal = this.work.task(chain.rootId)?.goal ?? current.source.content;
      const taskId = randomUUID();
      const goal = `Continue the unfinished part of the original owner request. Earlier task: ${task.id}.\n` +
        `Original task: ${chain.rootId}.\nOriginal task goal:\n${originalGoal}\n\nRemaining authorized work:\n${request.goal}\n\nObserved gap:\n${request.reason}\n` +
        'Inspect the earlier task experience and completed findings before acting. Preserve completed work and owner constraints. Do not repeat completed steps or add unrelated work.';
      this.work.apply({ kind: 'start', commandId: randomUUID(), taskId, sourceCommandId: job.commandId, model: job.request.model, goal });
      this.conversation.change(job.commandId, { taskIds: [...handling.taskIds, taskId],
        followThroughEligible: [...handling.followThroughEligible ?? [], taskId],
        followThrough: { ...handling.followThrough, [job.taskId]: { ...current.saved, committed: true,
          continuationTaskId: taskId, continuationRequest: request } } } as Partial<FollowThroughHandling>);
      return true;
    })();
  }
  initializeFollowThrough() {
    return this.db.transaction(() => {
      const tasks = this.work.snapshot().tasks;
      for (const handling of this.conversation.snapshot() as FollowThroughHandling[]) {
        if (handling.followThroughEligible !== undefined || handling.status !== 'handled') continue;
        const next = { ...handling, followThroughEligible: tasks.filter(task => task.sourceCommandId === handling.commandId && !task.parentId &&
          !['completed', 'failed', 'stopped'].includes(task.status)).map(task => task.id) };
        this.db.prepare('UPDATE input_handling SET value=? WHERE command_id=?').run(JSON.stringify(next), handling.commandId);
      }
    })();
  }
  prepareFollowThrough(instructions: string, tools: ToolSchema[] = []): FollowThroughJob | undefined {
    return this.db.transaction(() => {
      // Resolve newer owner input before composing an older answer.
      if (this.conversation.next() || this.conversation.holds().length) return undefined;
      const watermark = (this.db.prepare("SELECT coalesce(max(sequence),0) AS n FROM client_event WHERE kind='input.accepted'").get() as { n: number }).n;
      const candidates = this.db.prepare(`SELECT t.task_id AS id FROM task t JOIN input_handling h ON h.command_id=t.source_command_id
        WHERE t.parent_task_id IS NULL AND t.purpose<>'memory-review' AND t.status IN ('completed','failed') AND t.intent='run'
        AND CASE WHEN json_type(t.continuation,'$.result.summary')='text' THEN length(trim(json_extract(t.continuation,'$.result.summary'))) ELSE 0 END=0
        AND h.status='handled' AND json_extract(h.value,'$.status')='handled'
        AND json_extract(h.value,'$.stopped') IS NOT 1 AND json_extract(h.value,'$.deleted') IS NOT 1
        AND EXISTS(SELECT 1 FROM json_each(h.value,'$.taskIds') WHERE value=t.task_id)
        AND EXISTS(SELECT 1 FROM json_each(h.value,'$.followThroughEligible') WHERE value=t.task_id)
        AND json_extract(h.value,'$.followThrough."' || t.task_id || '".committed') IS NOT 1
        ORDER BY t.created_at,t.task_id`).all() as { id: string }[];
      for (const { id } of candidates) {
        const task = this.work.task(id)!;
        if (task.parentId || task.purpose === 'memory-review' || !['completed', 'failed'].includes(task.status) || task.intent !== 'run' || !task.sourceCommandId) continue;
        const handling = this.conversation.get(task.sourceCommandId) as FollowThroughHandling | undefined;
        if (!handling || handling.stopped || handling.deleted || handling.status !== 'handled' || !handling.taskIds.includes(task.id) || !handling.followThroughEligible?.includes(task.id) || handling.followThrough?.[task.id]?.committed) continue;
        const source = this.db.prepare(`${sourceQuery} WHERE c.command_id=? AND p.deleted_at IS NULL`).get(task.sourceCommandId) as InterpretationJob | undefined;
        if (!source) continue;
        const existing = handling.followThrough?.[task.id]?.job;
        if (existing?.taskRevision === task.revision && existing.watermark === watermark) {
          if ((handling.followThrough?.[task.id]?.failures ?? 0) >= followThroughPolicy.maximumFailures) continue;
          return existing;
        }
        const bounded = (value: unknown, limit: number = followThroughPolicy.taskPreviewCharacters): unknown => {
          const serialized = JSON.stringify(value) ?? 'null';
          return serialized.length <= limit ? value : { truncated: true, totalCharacters: serialized.length, excerpt: serialized.slice(0, limit) };
        };
        // Keep nearby earlier context and the newest corrections in separate budgets.
        const history = (['before', 'after'] as const).flatMap(direction => {
          const comparison = direction === 'before' ? '<' : '>';
          const rows = this.db.prepare(`SELECT c.command_id AS commandId,p.inline_text AS content,e.sequence FROM client_event e
            JOIN input_command c USING(command_id) JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
            JOIN payload p ON p.payload_id=r.content_payload_id WHERE e.kind='input.accepted' AND p.deleted_at IS NULL
            AND e.sequence ${comparison} (SELECT sequence FROM client_event WHERE kind='input.accepted' AND command_id=?)
            ORDER BY e.sequence DESC LIMIT ?`).all(source.commandId, direction === 'before' ? followThroughPolicy.historyBefore : followThroughPolicy.historyAfter) as { commandId: string; content: string; sequence: number }[];
          return rows.reverse().map(row => ({ ...row, content: bounded(row.content, followThroughPolicy.historyCharacters), consequences: bounded(this.conversation.get(row.commandId)?.consequences, followThroughPolicy.historyCharacters) }));
        });
        const observations = this.db.prepare(`SELECT o.operation_id AS operationId,o.adapter,a.outcome,substr(a.result,1,?) AS result,length(a.result)>? AS truncated FROM operation o JOIN operation_attempt a USING(operation_id)
          WHERE o.task_id=? AND o.adapter!='model' AND a.attempt_number=(SELECT max(attempt_number) FROM operation_attempt WHERE operation_id=o.operation_id) ORDER BY o.rowid DESC LIMIT ?`).all(followThroughPolicy.observationCharacters, followThroughPolicy.observationCharacters, task.id, followThroughPolicy.observationEntries);
        const state = task.continuation as { result?: unknown; messages?: unknown[] } | null;
        const chain = followThroughChain(handling, task.id);
        const children = (this.db.prepare(`SELECT task_id AS id FROM task WHERE parent_task_id=? ORDER BY created_at,task_id LIMIT ?`)
          .all(task.id, followThroughPolicy.childEntries) as { id: string }[]).reverse().map(({ id }) => this.work.task(id)!);
        const job: FollowThroughJob = { commandId: source.commandId, taskId: task.id, taskRevision: task.revision, watermark,
          request: { id: randomUUID(), model: task.model, sessionId: `conversation-follow-through-${task.id}`, tools, messages: [{ role: 'system', content: instructions }, { role: 'user', content: JSON.stringify({
            originalQuestion: source.content, history, originalTaskId: chain.rootId,
            priorContinuations: { total: chain.requests.length, items: chain.requests.slice(-followThroughPolicy.continuationHistoryEntries)
              .map(item => ({ ...item, goal: bounded(item.goal, followThroughPolicy.continuationHistoryCharacters), reason: bounded(item.reason, followThroughPolicy.continuationHistoryCharacters) })) },
            contextLimits: { before: followThroughPolicy.historyBefore, after: followThroughPolicy.historyAfter, historyCharacters: followThroughPolicy.historyCharacters, observations: followThroughPolicy.observationEntries, observationCharacters: followThroughPolicy.observationCharacters }, task: { ...task, continuation: bounded(task.continuation), result: bounded(state?.result), recentMessages: state?.messages?.slice(-followThroughPolicy.recentMessageEntries).map(item => bounded(item, followThroughPolicy.recentMessageCharacters)) }, observations,
            childResults: children.map(child => ({ id: child.id, goal: child.goal, status: child.status, result: bounded((child.continuation as { result?: unknown } | null)?.result ?? child.continuation, followThroughPolicy.childResultCharacters) })),
          }) }] } };
        const next = { ...handling, followThrough: { ...handling.followThrough, [task.id]: { job } } };
        this.db.prepare('UPDATE input_handling SET value=? WHERE command_id=?').run(JSON.stringify(next), source.commandId);
        return job;
      }
      return undefined;
    })();
  }
  retryFollowThrough(job: FollowThroughJob, error = 'The task answer did not complete.') {
    const handling = this.conversation.get(job.commandId) as FollowThroughHandling | undefined;
    const saved = handling?.followThrough?.[job.taskId];
    if (!handling || !saved || saved.committed || saved.job.request.id !== job.request.id) return;
    const next = { ...handling, followThrough: { ...handling.followThrough, [job.taskId]: { failures: (saved.failures ?? 0) + 1, error: error.slice(0, followThroughPolicy.errorCharacters), job: { ...job, request: { ...job.request, id: randomUUID() } } } } };
    this.db.prepare('UPDATE input_handling SET value=? WHERE command_id=?').run(JSON.stringify(next), job.commandId);
  }
  commitFollowThrough(job: FollowThroughJob, text: string): boolean {
    return this.db.transaction(() => {
      const handling = this.conversation.get(job.commandId) as FollowThroughHandling | undefined;
      const saved = handling?.followThrough?.[job.taskId];
      if (saved?.committed) return false;
      const task = this.work.task(job.taskId);
      const watermark = (this.db.prepare("SELECT coalesce(max(sequence),0) AS n FROM client_event WHERE kind='input.accepted'").get() as { n: number }).n;
      const source = this.db.prepare(`${sourceQuery} WHERE c.command_id=? AND p.deleted_at IS NULL`).get(job.commandId) as InterpretationJob | undefined;
      if (!handling || handling.deleted || handling.stopped || handling.status !== 'handled' || !source || this.conversation.next() || this.conversation.holds().length || !task || task.parentId || task.intent !== 'run' ||
          !['completed', 'failed'].includes(task.status) || taskAnswerText(task) !== undefined || task.revision !== job.taskRevision || watermark !== job.watermark || saved?.job.request.id !== job.request.id) return false;
      if (typeof text !== 'string' || !text.trim() || text.length > followThroughPolicy.maximumReplyCharacters) throw new CommandError('invalid_input', 'The task answer is empty or too long.');
      const consequence = { kind: 'reply' as const, text, span: { start: 0, end: source.content.length, quote: source.content } };
      this.conversation.change(job.commandId, { consequences: [...handling.consequences, consequence], taskReplies: [...handling.taskReplies ?? [], { ordinal: handling.consequences.length, taskId: task.id }],
        followThrough: { ...handling.followThrough, [task.id]: { job, committed: true } } } as Partial<FollowThroughHandling>);
      return true;
    })();
  }
}
