import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { parseConsequences, type Handling } from '../../../../packages/protocol/src/interpretation.ts';
import type { parseModelRequest } from '../models/request.ts';
type ModelRequest = ReturnType<typeof parseModelRequest> & {
  semanticRepairs?: number;
  connectionFailures?: number;
  retryReason?: import('../../../../packages/protocol/src/conversation-progress.ts').ConversationProgress['retryReason'];
};
import type { WorkStore } from '../work/store.ts';
import type { KnowledgeStore } from '../knowledge/store.ts';
import type { KnowledgeChange } from '../../../../packages/protocol/src/knowledge.ts';
import { interpretKnowledge } from './knowledge.ts';
import type { ScheduleStore } from '../scheduling/store.ts';
import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import { modelRetryDelay, restartedInference } from '../models/retry.ts';

export type InterpretationJob = { commandId: string; content: string; receivedAt: string; sourceRevisionId: string; targetId: string | null; attemptId: string | null; attemptNumber: number; request: ModelRequest | null; retryAt?: string | null };
export type FollowThroughJob = { commandId: string; taskId: string; taskRevision: number; watermark: number; request: ModelRequest };
type FollowThroughHandling = Handling & { followThroughEligible?: string[]; followThrough?: Record<string, { committed?: boolean; failures?: number; error?: string; job: FollowThroughJob }> };
const inputQuery = `SELECT c.command_id AS commandId,c.received_at AS receivedAt,c.source_revision_id AS sourceRevisionId,p.inline_text AS content,
  h.explicit_task_id AS targetId,h.attempt_id AS attemptId,a.request,json_extract(h.value,'$.retryAt') AS retryAt,
  (SELECT count(*) FROM interpretation_attempt ia WHERE ia.command_id=c.command_id) AS attemptNumber FROM input_handling h JOIN input_command c USING(command_id)
  JOIN knowledge_revision r ON r.revision_id=c.source_revision_id JOIN payload p ON p.payload_id=r.content_payload_id
  LEFT JOIN interpretation_attempt a ON a.attempt_id=h.attempt_id`;

export class InterpretationStore {
  constructor(private readonly db: Database.Database, private readonly work: WorkStore, private readonly knowledge: KnowledgeStore, private readonly schedules?: ScheduleStore) {}
  enqueue(commandId: string, targetId: string | null = null) {
    if (targetId && !this.work.task(targetId)) throw new CommandError('invalid_input', 'Unknown task target.');
    const value: Handling = { commandId, revision: 1, status: 'pending', consequences: [], taskIds: [] };
    this.db.prepare("INSERT INTO input_handling(command_id,status,explicit_task_id,value) VALUES(?,'pending',?,?)").run(commandId, targetId, JSON.stringify(value));
  }
  get(commandId: string): Handling | undefined {
    const row = this.db.prepare('SELECT value FROM input_handling WHERE command_id=?').get(commandId) as { value: string } | undefined;
    return row ? JSON.parse(row.value) : undefined;
  }
  snapshot(): Handling[] { return (this.db.prepare('SELECT value FROM input_handling ORDER BY rowid').all() as { value: string }[]).map(row => JSON.parse(row.value)); }
  contextRequest(): import('./usage.ts').ContextRequest | undefined {
    const row = this.db.prepare(`SELECT a.command_id AS commandId,a.request,h.status,m.value AS attempt FROM interpretation_attempt a
      JOIN input_handling h USING(command_id) JOIN input_command c USING(command_id)
      JOIN knowledge_revision r ON r.revision_id=c.source_revision_id JOIN payload p ON p.payload_id=r.content_payload_id
      LEFT JOIN model_attempt m USING(attempt_id) WHERE p.deleted_at IS NULL ORDER BY a.rowid DESC LIMIT 1`)
      .get() as { commandId: string; request: string; status: string; attempt: string | null } | undefined;
    return row ? { commandId: row.commandId, request: JSON.parse(row.request), active: row.status === 'interpreting',
      ...(row.attempt ? { attempt: JSON.parse(row.attempt) } : {}) } : undefined;
  }
  next(): InterpretationJob | undefined {
    const row = this.db.prepare(`${inputQuery} WHERE h.status IN ('pending','interpreting') ORDER BY c.rowid LIMIT 1`).get() as Omit<InterpretationJob, 'request'> & { request: string | null } | undefined;
    return row ? { ...row, request: row.request ? JSON.parse(row.request) : null } : undefined;
  }
  private change(commandId: string, patch: Partial<Handling>) {
    const prior = this.get(commandId);
    if (!prior) throw new CommandError('conflict', 'Unknown interpretation.');
    const next = { ...prior, ...patch, revision: prior.revision + 1 };
    if (next.error === undefined) delete next.error;
    if (next.retryAt === undefined) delete next.retryAt;
    this.db.prepare('UPDATE input_handling SET revision=?,status=?,value=? WHERE command_id=?').run(next.revision, next.status, JSON.stringify(next), commandId);
    this.db.prepare('UPDATE input_command SET handling=? WHERE command_id=?').run(next.status, commandId);
    this.db.prepare("INSERT INTO client_event(event_id,conversation_id,command_id,kind,value,committed_at) VALUES(?,'main',?,'input.handled',?,?)")
      .run(randomUUID(), commandId, JSON.stringify(next), new Date().toISOString());
    return next;
  }
  prepare(commandId: string, request: ModelRequest): InterpretationJob {
    return this.db.transaction(() => {
      const next = this.next();
      if (!next || next.commandId !== commandId || next.attemptId) throw new CommandError('conflict', 'Input interpretation changed.');
      this.db.prepare("INSERT INTO interpretation_attempt VALUES(?,?,?,'prepared',NULL,NULL,?)").run(request.id, commandId, JSON.stringify(request), new Date().toISOString());
      this.db.prepare('UPDATE input_handling SET attempt_id=? WHERE command_id=?').run(request.id, commandId);
      this.change(commandId, { status: 'interpreting', error: undefined, retryAt: undefined });
      return { ...next, attemptId: request.id, request };
    })();
  }
  fail(commandId: string, attemptId: string, error: string) {
    return this.db.transaction(() => {
      const active = this.db.prepare("SELECT 1 FROM input_handling WHERE command_id=? AND attempt_id=? AND status='interpreting'").get(commandId, attemptId);
      if (!active) return this.get(commandId);
      this.db.prepare("UPDATE interpretation_attempt SET status='failed',error=? WHERE attempt_id=?").run(error, attemptId);
      return this.change(commandId, { status: 'failed', error, retryAt: undefined });
    })();
  }
  retry(commandId: string, retryAt?: string) {
    return this.db.transaction(() => {
      const prior = this.get(commandId);
      if (!prior || prior.status !== 'failed' && !prior.stopped || prior.deleted) throw new CommandError('conflict', 'Only retained failed or stopped interpretation can be retried.');
      this.db.prepare('UPDATE input_handling SET attempt_id=NULL WHERE command_id=?').run(commandId);
      return this.change(commandId, { status: 'pending', error: undefined, retryAt, stopped: undefined });
    })();
  }
  stop(commandId: string) {
    return this.db.transaction(() => {
      const prior = this.get(commandId);
      if (!prior || prior.deleted) throw new CommandError('conflict', 'Unknown retained input.');
      if (!['pending', 'interpreting'].includes(prior.status)) return prior;
      this.db.prepare("UPDATE interpretation_attempt SET status='failed',error=? WHERE attempt_id=(SELECT attempt_id FROM input_handling WHERE command_id=?) AND status='prepared'")
        .run('The owner stopped this reply.', commandId);
      return this.change(commandId, { status: 'handled', stopped: true, error: undefined, retryAt: undefined });
    })();
  }
  recoverConflicts() {
    return this.db.transaction(() => {
      const rows = this.db.prepare(`SELECT h.command_id AS id,json_extract(h.value,'$.error') AS error,m.value AS model FROM input_handling h LEFT JOIN model_attempt m ON m.attempt_id=h.attempt_id
        WHERE h.status='failed' AND coalesce(json_extract(h.value,'$.deleted'),0)=0 AND
        (json_extract(h.value,'$.error')=? OR json_extract(m.value,'$.failure.code')='rate_limited' OR json_extract(m.value,'$.status')='interrupted')`)
        .all('The task changed while Ada was interpreting this message. Retry with the current task state.') as { id: string; error: string; model: string | null }[];
      let recovered = 0;
      for (const row of rows) {
        const model = row.model ? JSON.parse(row.model) as ModelAttempt : undefined;
        if (row.error !== 'The task changed while Ada was interpreting this message. Retry with the current task state.' &&
          model?.failure?.code !== 'rate_limited' && !(model && restartedInference(model))) continue;
        const retryAt = model?.failure?.code === 'rate_limited' ? new Date(Math.max(Date.now(),
          Date.parse(model.endedAt ?? model.startedAt) + modelRetryDelay(model.failure, 500))).toISOString() : undefined;
        this.retry(row.id, retryAt);
        recovered++;
      }
      return recovered;
    })();
  }
  rebase(commandId: string, attemptId: string) {
    return this.db.transaction(() => {
      const active = this.db.prepare("SELECT 1 FROM input_handling WHERE command_id=? AND attempt_id=? AND status='interpreting'").get(commandId, attemptId);
      if (!active) return false;
      this.db.prepare("UPDATE interpretation_attempt SET status='continued' WHERE attempt_id=?").run(attemptId);
      this.db.prepare('UPDATE input_handling SET attempt_id=NULL WHERE command_id=?').run(commandId);
      this.change(commandId, { status: 'pending', error: undefined, retryAt: undefined });
      return true;
    })();
  }
  holds() { return this.db.prepare('SELECT command_id AS sourceCommandId,task_id AS taskId FROM control_hold').all() as { sourceCommandId: string; taskId: string }[]; }
  initializeFollowThrough() {
    return this.db.transaction(() => {
      const tasks = this.work.snapshot().tasks;
      for (const handling of this.snapshot() as FollowThroughHandling[]) {
        if (handling.followThroughEligible !== undefined || handling.status !== 'handled') continue;
        const next = { ...handling, followThroughEligible: tasks.filter(task => task.sourceCommandId === handling.commandId && !task.parentId &&
          !['completed', 'failed', 'stopped'].includes(task.status)).map(task => task.id) };
        this.db.prepare('UPDATE input_handling SET value=? WHERE command_id=?').run(JSON.stringify(next), handling.commandId);
      }
    })();
  }
  prepareFollowThrough(instructions: string): FollowThroughJob | undefined {
    return this.db.transaction(() => {
      // Resolve newer owner input before composing an older answer.
      if (this.next() || this.holds().length) return undefined;
      const watermark = (this.db.prepare("SELECT coalesce(max(sequence),0) AS n FROM client_event WHERE kind='input.accepted'").get() as { n: number }).n;
      const tasks = this.work.snapshot().tasks;
      for (const task of [...tasks].reverse()) {
        if (task.parentId || task.purpose === 'memory-review' || !['completed', 'failed'].includes(task.status) || task.intent !== 'run' || !task.sourceCommandId) continue;
        const handling = this.get(task.sourceCommandId) as FollowThroughHandling | undefined;
        if (!handling || handling.stopped || handling.deleted || handling.status !== 'handled' || !handling.taskIds.includes(task.id) || !handling.followThroughEligible?.includes(task.id) || handling.followThrough?.[task.id]?.committed) continue;
        const source = this.db.prepare(`${inputQuery} WHERE c.command_id=? AND p.deleted_at IS NULL`).get(task.sourceCommandId) as InterpretationJob | undefined;
        if (!source) continue;
        const existing = handling.followThrough?.[task.id]?.job;
        if (existing?.taskRevision === task.revision && existing.watermark === watermark) {
          if ((handling.followThrough?.[task.id]?.failures ?? 0) >= 3) continue;
          return existing;
        }
        const bounded = (value: unknown, limit = 16_000): unknown => {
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
            ORDER BY e.sequence DESC LIMIT ?`).all(source.commandId, direction === 'before' ? 24 : 32) as { commandId: string; content: string; sequence: number }[];
          return rows.reverse().map(row => ({ ...row, content: bounded(row.content, 1000), consequences: bounded(this.get(row.commandId)?.consequences, 1000) }));
        });
        const observations = this.db.prepare(`SELECT o.operation_id AS operationId,o.adapter,a.outcome,substr(a.result,1,4000) AS result,length(a.result)>4000 AS truncated FROM operation o JOIN operation_attempt a USING(operation_id)
          WHERE o.task_id=? AND o.adapter!='model' AND a.attempt_number=(SELECT max(attempt_number) FROM operation_attempt WHERE operation_id=o.operation_id) ORDER BY o.rowid DESC LIMIT 12`).all(task.id);
        const state = task.continuation as { result?: unknown; messages?: unknown[] } | null;
        const job: FollowThroughJob = { commandId: source.commandId, taskId: task.id, taskRevision: task.revision, watermark,
          request: { id: randomUUID(), model: task.model, tools: [], messages: [{ role: 'system', content: instructions }, { role: 'user', content: JSON.stringify({
            originalQuestion: source.content, history, contextLimits: { before: 24, after: 32, historyCharacters: 1000, observations: 12, observationCharacters: 4000 }, task: { ...task, continuation: bounded(task.continuation), result: bounded(state?.result), recentMessages: state?.messages?.slice(-12).map(item => bounded(item, 1500)) }, observations,
            childResults: tasks.filter(child => child.parentId === task.id).slice(-16).map(child => ({ id: child.id, goal: child.goal, status: child.status, result: bounded((child.continuation as { result?: unknown } | null)?.result ?? child.continuation, 4000) })),
          }) }] } };
        const next = { ...handling, followThrough: { ...handling.followThrough, [task.id]: { job } } };
        this.db.prepare('UPDATE input_handling SET value=? WHERE command_id=?').run(JSON.stringify(next), source.commandId);
        return job;
      }
      return undefined;
    })();
  }
  retryFollowThrough(job: FollowThroughJob, error = 'The task answer did not complete.') {
    const handling = this.get(job.commandId) as FollowThroughHandling | undefined;
    const saved = handling?.followThrough?.[job.taskId];
    if (!handling || !saved || saved.committed || saved.job.request.id !== job.request.id) return;
    const next = { ...handling, followThrough: { ...handling.followThrough, [job.taskId]: { failures: (saved.failures ?? 0) + 1, error: error.slice(0, 1000), job: { ...job, request: { ...job.request, id: randomUUID() } } } } };
    this.db.prepare('UPDATE input_handling SET value=? WHERE command_id=?').run(JSON.stringify(next), job.commandId);
  }
  commitFollowThrough(job: FollowThroughJob, text: string): boolean {
    return this.db.transaction(() => {
      const handling = this.get(job.commandId) as FollowThroughHandling | undefined;
      const saved = handling?.followThrough?.[job.taskId];
      if (saved?.committed) return false;
      const task = this.work.task(job.taskId);
      const watermark = (this.db.prepare("SELECT coalesce(max(sequence),0) AS n FROM client_event WHERE kind='input.accepted'").get() as { n: number }).n;
      const source = this.db.prepare(`${inputQuery} WHERE c.command_id=? AND p.deleted_at IS NULL`).get(job.commandId) as InterpretationJob | undefined;
      if (!handling || handling.deleted || handling.stopped || handling.status !== 'handled' || !source || this.next() || this.holds().length || !task || task.parentId || task.intent !== 'run' ||
          !['completed', 'failed'].includes(task.status) || task.revision !== job.taskRevision || watermark !== job.watermark || saved?.job.request.id !== job.request.id) return false;
      if (typeof text !== 'string' || !text.trim() || text.length > 64_000) throw new CommandError('invalid_input', 'The task answer is empty or too long.');
      const consequence = { kind: 'reply' as const, text, span: { start: 0, end: source.content.length, quote: source.content } };
      this.change(job.commandId, { consequences: [...handling.consequences, consequence], taskReplies: [...handling.taskReplies ?? [], { ordinal: handling.consequences.length, taskId: task.id }],
        followThrough: { ...handling.followThrough, [task.id]: { job, committed: true } } } as Partial<FollowThroughHandling>);
      return true;
    })();
  }
  history(commandId: string, query = '', cursor?: number, direction: 'before' | 'after' = 'before') {
    const boundary = cursor ?? (direction === 'before' ? Number.MAX_SAFE_INTEGER : 0);
    if (typeof query !== 'string' || query.length > 1000 || !Number.isSafeInteger(boundary) || boundary < 0 || !['before', 'after'].includes(direction)) throw new CommandError('invalid_input', 'Invalid history lookup.');
    const range = direction === 'before' ? 'e.sequence < min' : 'e.sequence > max';
    const items = this.db.prepare(`SELECT e.sequence,c.command_id AS commandId,c.received_at AS receivedAt,p.inline_text AS content,h.value AS handling
      FROM client_event e JOIN input_command c USING(command_id) JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
      JOIN payload p ON p.payload_id=r.content_payload_id LEFT JOIN input_handling h USING(command_id)
      WHERE e.kind='input.accepted' AND ${range}(?,(SELECT sequence FROM client_event WHERE command_id=? AND kind='input.accepted'))
      AND p.deleted_at IS NULL AND instr(lower(p.inline_text),lower(?))>0 ORDER BY e.sequence ${direction === 'before' ? 'DESC' : 'ASC'} LIMIT 13`).all(boundary, commandId, query) as { sequence: number; commandId: string; receivedAt: string; content: string; handling: string | null }[];
    return { items: items.slice(0, 12).map(item => ({ ...item, handling: item.handling ? JSON.parse(item.handling) as Handling : null })),
      direction, nextCursor: items.length > 12 ? items[11]!.sequence : null };
  }
  continue(commandId: string, attemptId: string, request: ModelRequest, retryAt?: string) {
    return this.db.transaction(() => {
      const job = this.next();
      if (!job || job.commandId !== commandId || job.attemptId !== attemptId) throw new CommandError('conflict', 'The interpretation is no longer current.');
      this.db.prepare("UPDATE interpretation_attempt SET status='continued' WHERE attempt_id=?").run(attemptId);
      this.db.prepare("INSERT INTO interpretation_attempt VALUES(?,?,?,'prepared',NULL,NULL,?)").run(request.id, commandId, JSON.stringify(request), new Date().toISOString());
      this.db.prepare('UPDATE input_handling SET attempt_id=? WHERE command_id=?').run(request.id, commandId);
      if (retryAt !== undefined && !Number.isFinite(Date.parse(retryAt))) throw new CommandError('invalid_input', 'Invalid interpretation retry time.');
      if (retryAt || this.get(commandId)?.retryAt) this.change(commandId, { retryAt });
      return { ...job, attemptId: request.id, request, retryAt };
    })();
  }
  commit(commandId: string, attemptId: string, raw: unknown, proposedKnowledge?: unknown): Handling {
    return this.db.transaction(() => {
      const proposal = JSON.stringify(proposedKnowledge === undefined ? raw : { consequences: raw, knowledge: proposedKnowledge });
      const stored = this.db.prepare('SELECT status,proposal FROM interpretation_attempt WHERE attempt_id=? AND command_id=?').get(attemptId, commandId) as { status: string; proposal: string | null } | undefined;
      if (stored?.status === 'committed') {
        if (stored.proposal !== proposal) throw new CommandError('conflict', 'That interpretation already committed different consequences.');
        return this.get(commandId)!;
      }
      const job = this.next();
      if (!job || job.commandId !== commandId || job.attemptId !== attemptId || !job.request || stored?.status !== 'prepared') throw new CommandError('conflict', 'The interpretation is no longer current.');
      const consequences = parseConsequences(raw, job.content), taskIds: string[] = [];
      const source = this.db.prepare('SELECT record_id AS id FROM knowledge_revision WHERE revision_id=?').get(job.sourceRevisionId) as { id: string };
      const structured = interpretKnowledge(proposedKnowledge, consequences, { recordId: source.id, revisionId: job.sourceRevisionId });
      const knowledge = structured.assigned;
      const changes = [...structured.changes];
      for (const [index, item] of consequences.entries()) if ((item.kind === 'note' || item.kind === 'tentative') && !knowledge.has(index)) {
        const change: KnowledgeChange = {
        recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
        content: { kind: 'statement', mode: 'inference', text: item.meaning, uncertainty: item.kind === 'tentative' ? 'tentative' : 'unknown',
          scope: { mode: 'unknown', basis: 'inferred', description: '', entities: [] } },
        links: [{ recordId: source.id, revisionId: job.sourceRevisionId, role: 'derived_from', span: item.span }],
        };
        knowledge.set(index, change); changes.push(change);
      }
      if (changes.length) this.knowledge.commit({ id: attemptId, causeId: commandId, changes });
      for (const [ordinal, item] of consequences.entries()) {
        let taskId: string | null = 'taskId' in item ? item.taskId : null;
        // Natural controls may span execution progress, but cannot override newer owner intent.
        const revision = 'revision' in item && 'taskId' in item ? this.work.rebaseProgress(item.taskId, item.revision) : undefined;
        if (item.kind === 'start') {
          taskId = randomUUID();
          this.work.apply({ kind: 'start', commandId: randomUUID(), taskId, sourceCommandId: commandId, goal: item.goal, model: job.request.model });
        } else if (item.kind === 'schedule') {
          if (!this.schedules) throw new CommandError('invalid_input', 'Scheduling is unavailable in this runtime.');
          this.schedules.create(randomUUID(), randomUUID(), commandId, job.request.model, item.spec);
        } else if (item.kind === 'schedule-control') {
          if (!this.schedules) throw new CommandError('invalid_input', 'Scheduling is unavailable in this runtime.');
          this.schedules.control(randomUUID(), { id: item.scheduleId, revision: item.revision, action: item.action, ...(item.spec ? { spec: item.spec } : {}) });
        } else if (item.kind === 'hold') {
          this.work.hold(commandId, item.taskId, revision!);
        } else if (['steer', 'stop', 'pause', 'resume'].includes(item.kind)) {
          if (item.kind === 'steer') this.work.apply({ kind: item.kind, commandId: randomUUID(), taskId: item.taskId, revision: revision!, goal: item.goal });
          else if (item.kind === 'stop' || item.kind === 'pause' || item.kind === 'resume') this.work.apply({ kind: item.kind, commandId: randomUUID(), taskId: item.taskId, revision: revision! });
        }
        if (taskId) taskIds.push(taskId);
        this.db.prepare('INSERT INTO interpretation_consequence VALUES(?,?,?,?,?,?,?,?)').run(attemptId, ordinal, job.sourceRevisionId, item.span.start, item.span.end, JSON.stringify(item), taskId, knowledge.get(ordinal)?.recordId ?? null);
      }
      for (const item of consequences) if (item.kind === 'resolve') {
        if (!this.holds().some(hold => hold.sourceCommandId === item.sourceCommandId && hold.taskId === item.taskId) ||
            item.resolution === 'applied' && !consequences.some(change => 'taskId' in change && change.taskId === item.taskId && ['steer', 'stop', 'pause'].includes(change.kind))) {
          throw new CommandError('conflict', 'Resolve the actual held correction with its outcome.');
        }
        this.work.releaseHold(item.sourceCommandId, item.taskId);
      }
      this.db.prepare("UPDATE interpretation_attempt SET status='committed',proposal=? WHERE attempt_id=?").run(proposal, attemptId);
      return this.change(commandId, { status: consequences.some(item => item.kind === 'clarify' || item.kind === 'hold') ? 'needs_input' : 'handled', consequences, taskIds: [...new Set(taskIds)], followThroughEligible: [...new Set(taskIds)],
        knowledgeIds: changes.map(change => change.recordId), error: undefined, retryAt: undefined } as Partial<FollowThroughHandling>);
    })();
  }
}

export type InterpretationMethod = keyof InterpretationStore;
export type InterpretationRequest = { [K in InterpretationMethod]: { method: K; args: Parameters<InterpretationStore[K]> } }[InterpretationMethod];
export function executeInterpretation(store: InterpretationStore, request: InterpretationRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
