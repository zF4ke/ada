import type Database from 'better-sqlite3';
import { readContextJson, storeContextJson } from '../context-storage.ts';
import { randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { parseConsequences, type Handling } from '../../../../packages/protocol/src/interpretation.ts';
import type { parseModelRequest } from '../models/request.ts';
type ModelRequest = ReturnType<typeof parseModelRequest> & {
  semanticRepairs?: number;
  connectionFailures?: number;
  retryReason?: import('../../../../packages/protocol/src/conversation-progress.ts').ConversationProgress['retryReason'];
  providerFailure?: { code: string; message: string };
};
import type { RecallStore } from '../knowledge/recall-store.ts';
import type { RecallUse } from '../../../../packages/protocol/src/retrieval.ts';
import type { WorkStore } from '../work/store.ts';
import type { KnowledgeStore } from '../knowledge/store.ts';
import type { KnowledgeChange } from '../../../../packages/protocol/src/knowledge.ts';
import { interpretKnowledge } from './knowledge.ts';
import type { ScheduleStore } from '../scheduling/store.ts';
import type { ModelAttempt } from '../../../../packages/protocol/src/models.ts';
import { modelRetryDelay, restartedInference, codexQuotaExhausted } from '../models/retry.ts';
import { conversationDiagnostics } from './diagnostics.ts';
import { FollowThroughStore } from './follow-through-store.ts';
import { publicHandling } from './handling-presentation.ts';
import type { ChatMessage, ToolSchema } from '../models/request.ts';
import { conversationExchange } from './transcript.ts';
import { conversationContextPolicy } from '../models/context-budget.ts';

export type InterpretationJob = { commandId: string; content: string; receivedAt: string; sourceRevisionId: string; targetId: string | null; attemptId: string | null; attemptNumber: number; request: ModelRequest | null; retryAt?: string | null };
export type FollowThroughJob = { commandId: string; taskId: string; taskRevision: number; watermark: number; request: ModelRequest };
export type FollowThroughHandling = Handling & { followThroughEligible?: string[]; followThrough?: Record<string, { committed?: boolean; continuationTaskId?: string; continuationRequest?: { goal: string; reason: string }; failures?: number; error?: string; job: FollowThroughJob }> };
const inputQuery = `SELECT c.command_id AS commandId,c.received_at AS receivedAt,c.source_revision_id AS sourceRevisionId,p.inline_text AS content,
  h.explicit_task_id AS targetId,h.attempt_id AS attemptId,a.request,json_extract(h.value,'$.retryAt') AS retryAt,
  (SELECT count(*) FROM interpretation_attempt ia WHERE ia.command_id=c.command_id) AS attemptNumber FROM input_handling h JOIN input_command c USING(command_id)
  JOIN knowledge_revision r ON r.revision_id=c.source_revision_id JOIN payload p ON p.payload_id=r.content_payload_id
  LEFT JOIN interpretation_attempt a ON a.attempt_id=h.attempt_id`;

export class InterpretationStore {
  private readonly followThrough: FollowThroughStore;
  constructor(private readonly db: Database.Database, private readonly work: WorkStore, private readonly knowledge: KnowledgeStore, private readonly schedules?: ScheduleStore, private readonly recall?: RecallStore) {
    this.followThrough = new FollowThroughStore(db, work, {
      get: id => this.get(id), snapshot: () => this.snapshot(), next: () => this.next(), holds: () => this.holds(),
      change: (id, patch) => this.change(id, patch),
    });
  }
  enqueue(commandId: string, targetId: string | null = null) {
    if (targetId && !this.work.task(targetId)) throw new CommandError('invalid_input', 'Unknown task target.');
    const value: Handling = { commandId, revision: 1, status: 'pending', consequences: [], taskIds: [] };
    this.db.prepare("INSERT INTO input_handling(command_id,status,explicit_task_id,value) VALUES(?,'pending',?,?)").run(commandId, targetId, JSON.stringify(value));
  }
  get(commandId: string): Handling | undefined {
    const row = this.db.prepare('SELECT value FROM input_handling WHERE command_id=?').get(commandId) as { value: string } | undefined;
    return row ? JSON.parse(row.value) : undefined;
  }
  diagnostics(commandId?: string, before?: number) { return conversationDiagnostics(this.db, commandId, before); }
  snapshot(): Handling[] { return (this.db.prepare('SELECT value FROM input_handling ORDER BY rowid').all() as { value: string }[]).map(row => JSON.parse(row.value)); }
  contextRequest(): import('./usage.ts').ContextRequest | undefined {
    const row = this.db.prepare(`SELECT a.command_id AS commandId,a.request,h.status,m.value AS attempt FROM interpretation_attempt a
      JOIN input_handling h USING(command_id) JOIN input_command c USING(command_id)
      JOIN knowledge_revision r ON r.revision_id=c.source_revision_id JOIN payload p ON p.payload_id=r.content_payload_id
      LEFT JOIN model_attempt m USING(attempt_id) WHERE p.deleted_at IS NULL ORDER BY a.rowid DESC LIMIT 1`)
      .get() as { commandId: string; request: string; status: string; attempt: string | null } | undefined;
    return row ? { commandId: row.commandId, request: JSON.parse(readContextJson(this.db, row.request)), active: row.status === 'interpreting',
      ...(row.attempt ? { attempt: JSON.parse(row.attempt) } : {}) } : undefined;
  }
  next(): InterpretationJob | undefined {
    const row = this.db.prepare(`${inputQuery} WHERE h.status IN ('pending','interpreting') ORDER BY c.rowid LIMIT 1`).get() as Omit<InterpretationJob, 'request'> & { request: string | null } | undefined;
    return row ? { ...row, request: row.request ? JSON.parse(readContextJson(this.db, row.request)) : null } : undefined;
  }
  private change(commandId: string, patch: Partial<Handling>) {
    const prior = this.get(commandId);
    if (!prior) throw new CommandError('conflict', 'Unknown interpretation.');
    const next = { ...prior, ...patch, revision: prior.revision + 1 };
    const delivery = { sequence: (this.db.prepare('SELECT coalesce(max(sequence),0)+1 AS sequence FROM client_event').get() as { sequence: number }).sequence, at: new Date().toISOString() };
    next.deliveries = next.consequences.map((item, index) => JSON.stringify(item) === JSON.stringify(prior.consequences[index]) && prior.deliveries?.[index] ? prior.deliveries[index]! : delivery);
    if (next.error === undefined) delete next.error;
    if (next.retryAt === undefined) delete next.retryAt;
    this.db.prepare('UPDATE input_handling SET revision=?,status=?,value=? WHERE command_id=?').run(next.revision, next.status, JSON.stringify(next), commandId);
    this.db.prepare('UPDATE input_command SET handling=? WHERE command_id=?').run(next.status, commandId);
    this.db.prepare("INSERT INTO client_event(event_id,conversation_id,command_id,kind,value,committed_at) VALUES(?,'main',?,'input.handled',?,?)")
      .run(randomUUID(), commandId, JSON.stringify(publicHandling(next)), new Date().toISOString());
    return next;
  }
  prepare(commandId: string, request: ModelRequest): InterpretationJob {
    return this.db.transaction(() => {
      const next = this.next();
      if (!next || next.commandId !== commandId || next.attemptId) throw new CommandError('conflict', 'Input interpretation changed.');
      this.db.prepare("INSERT INTO interpretation_attempt VALUES(?,?,?,'prepared',NULL,NULL,?)").run(request.id, commandId, storeContextJson(this.db, 'interpretation', request.id, JSON.stringify(request)), new Date().toISOString());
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
        (json_extract(h.value,'$.error')=? OR json_extract(m.value,'$.failure.code') IN ('rate_limited','codex_usageLimitExceeded','codex_unavailable') OR json_extract(m.value,'$.status')='interrupted')`)
        .all('The task changed while Ada was interpreting this message. Retry with the current task state.') as { id: string; error: string; model: string | null }[];
      let recovered = 0;
      for (const row of rows) {
        const model = row.model ? JSON.parse(row.model) as ModelAttempt : undefined;
        if (row.error !== 'The task changed while Ada was interpreting this message. Retry with the current task state.' &&
          model?.failure?.code !== 'rate_limited' && !(model && (codexQuotaExhausted(model) || restartedInference(model)))) continue;
        const retryAt = model && (model.failure?.code === 'rate_limited' || codexQuotaExhausted(model)) ? new Date(Math.max(Date.now(),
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
  initializeFollowThrough() { return this.followThrough.initializeFollowThrough(); }
  prepareFollowThrough(instructions: string, tools: ToolSchema[] = []) { return this.followThrough.prepareFollowThrough(instructions, tools); }
  retryFollowThrough(job: FollowThroughJob, error?: string) { return this.followThrough.retryFollowThrough(job, error); }
  commitFollowThrough(job: FollowThroughJob, text: string) { return this.db.transaction(() => {
    this.recall?.answer({ commandId: job.commandId, taskId: job.taskId });
    return this.followThrough.commitFollowThrough(job, text);
  })(); }
  continueFollowThrough(job: FollowThroughJob, messages: ChatMessage[], rejected = false) { return this.followThrough.continueFollowThrough(job, messages, rejected); }
  requestFollowThroughContinuation(job: FollowThroughJob, request: { goal: string; reason: string }) { return this.followThrough.requestFollowThroughContinuation(job, request); }
  history(commandId: string, query = '', cursor?: number, direction: 'before' | 'after' = 'before') {
    const boundary = cursor ?? (direction === 'before' ? Number.MAX_SAFE_INTEGER : 0);
    if (typeof query !== 'string' || query.length > 1000 || !Number.isSafeInteger(boundary) || boundary < 0 || !['before', 'after'].includes(direction)) throw new CommandError('invalid_input', 'Invalid history lookup.');
    const range = direction === 'before' ? 'e.sequence < min' : 'e.sequence > max';
    const items = this.db.prepare(`SELECT e.sequence,c.command_id AS commandId,c.received_at AS receivedAt,p.inline_text AS content,h.value AS handling
      FROM client_event e JOIN input_command c USING(command_id) JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
      JOIN payload p ON p.payload_id=r.content_payload_id LEFT JOIN input_handling h USING(command_id)
      WHERE e.kind='input.accepted' AND ${range}(?,(SELECT sequence FROM client_event WHERE command_id=? AND kind='input.accepted'))
      AND p.deleted_at IS NULL AND instr(lower(p.inline_text),lower(?))>0 ORDER BY e.sequence ${direction === 'before' ? 'DESC' : 'ASC'} LIMIT 13`).all(boundary, commandId, query) as { sequence: number; commandId: string; receivedAt: string; content: string; handling: string | null }[];
    return { items: items.slice(0, 12).map(item => ({ ...item, handling: item.handling ? publicHandling(JSON.parse(item.handling)) : null })),
      direction, nextCursor: items.length > 12 ? items[11]!.sequence : null };
  }
  bootstrapHistory(commandId: string) {
    const recent = this.history(commandId), identities = new Set<string>();
    const prior = this.db.prepare(`SELECT a.request,a.command_id AS commandId,e.sequence FROM interpretation_attempt a
      JOIN client_event e ON e.command_id=a.command_id AND e.kind='input.accepted'
      WHERE a.status='committed' AND e.sequence<(SELECT sequence FROM client_event WHERE command_id=? AND kind='input.accepted')
      ORDER BY e.sequence DESC LIMIT 1`).get(commandId) as { request: string; commandId: string; sequence: number } | undefined;
    let appending = false;
    if (prior) {
      identities.add(prior.commandId);
      const request = JSON.parse(readContextJson(this.db, prior.request)) as ModelRequest;
      for (const message of request.messages) if (message.role === 'user' && typeof message.content === 'string') {
        try {
          const payload = JSON.parse(message.content);
          if (payload?.currentSource && payload.history?.mode === 'append' && Array.isArray(payload.history.items)) {
            appending = true;
            for (const item of payload.history.items) if (typeof item.commandId === 'string') identities.add(item.commandId);
          }
        } catch { /* Historical plain text is not a context envelope. */ }
      }
    }
    for (const item of recent.items) if (!appending || item.sequence > prior!.sequence || item.handling?.consequences.some(consequence => ['note', 'tentative'].includes(consequence.kind))) identities.add(item.commandId);
    // Read current retained records again. A cached prompt cannot revive erased
    // sources or hide a later correction to Ada's reply.
    const items = this.db.prepare(`SELECT e.sequence,c.command_id AS commandId,c.received_at AS receivedAt,p.inline_text AS content,h.value AS handling
      FROM client_event e JOIN input_command c USING(command_id) JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
      JOIN payload p ON p.payload_id=r.content_payload_id LEFT JOIN input_handling h USING(command_id)
      WHERE e.kind='input.accepted' AND e.sequence<(SELECT sequence FROM client_event WHERE command_id=? AND kind='input.accepted')
      AND c.command_id IN (SELECT value FROM json_each(?)) AND p.deleted_at IS NULL ORDER BY e.sequence DESC`)
      .all(commandId, JSON.stringify([...identities])) as { sequence: number; commandId: string; receivedAt: string; content: string; handling: string | null }[];
    const retentionEpoch = (this.db.prepare('SELECT deletion_id AS id FROM knowledge_deletion_job ORDER BY rowid DESC LIMIT 1').get() as { id: string } | undefined)?.id ?? null;
    const oldest = items.at(-1)?.sequence;
    const earlier = oldest !== undefined && this.db.prepare(`SELECT 1 FROM client_event e JOIN input_command c USING(command_id)
      JOIN knowledge_revision r ON r.revision_id=c.source_revision_id JOIN payload p ON p.payload_id=r.content_payload_id
      WHERE e.kind='input.accepted' AND e.sequence<? AND p.deleted_at IS NULL LIMIT 1`).get(oldest);
    return { ...recent, nextCursor: earlier ? oldest! : null, mode: 'append', retentionEpoch,
      items: items.map(item => conversationExchange({ ...item, handling: item.handling ? publicHandling(JSON.parse(item.handling)) : null })) };
  }
  committedContinuation(commandId: string, model: string): ChatMessage[] {
    const row = this.db.prepare(`SELECT a.command_id AS commandId,a.request,m.value FROM interpretation_attempt a
      JOIN client_event e ON e.command_id=a.command_id AND e.kind='input.accepted'
      JOIN input_command c ON c.command_id=a.command_id JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
      JOIN payload p ON p.payload_id=r.content_payload_id LEFT JOIN model_attempt m ON m.attempt_id=a.attempt_id
      WHERE a.status='committed' AND p.deleted_at IS NULL
      AND e.sequence<(SELECT sequence FROM client_event WHERE command_id=? AND kind='input.accepted')
      ORDER BY e.sequence DESC LIMIT 1`).get(commandId) as { commandId: string; request: string; value: string | null } | undefined;
    if (!row?.value || (JSON.parse(readContextJson(this.db, row.request)) as ModelRequest).model !== model) return [];
    const attempt = JSON.parse(row.value) as ModelAttempt, continuation = attempt.continuation as ChatMessage | undefined;
    const call = continuation?.tool_calls?.[0], handling = this.get(row.commandId);
    if (attempt.status !== 'complete' || continuation?.role !== 'assistant' || continuation.tool_calls?.length !== 1 || call?.function.name !== 'interpret_input' || !handling || !['handled', 'needs_input'].includes(handling.status)) return [];
    const messages: ChatMessage[] = [continuation, { role: 'tool', tool_call_id: call.id, content: JSON.stringify({ outcome: 'committed', commandId: row.commandId, revision: handling.revision, taskIds: handling.taskIds }) }];
    return Buffer.byteLength(JSON.stringify(messages)) <= conversationContextPolicy.maximumNativeReceiptBytes ? messages : [];
  }
  continue(commandId: string, attemptId: string, request: ModelRequest, retryAt?: string) {
    return this.db.transaction(() => {
      const job = this.next();
      if (!job || job.commandId !== commandId || job.attemptId !== attemptId) throw new CommandError('conflict', 'The interpretation is no longer current.');
      this.db.prepare("UPDATE interpretation_attempt SET status='continued' WHERE attempt_id=?").run(attemptId);
      this.db.prepare("INSERT INTO interpretation_attempt VALUES(?,?,?,'prepared',NULL,NULL,?)").run(request.id, commandId, storeContextJson(this.db, 'interpretation', request.id, JSON.stringify(request)), new Date().toISOString());
      this.db.prepare('UPDATE input_handling SET attempt_id=? WHERE command_id=?').run(request.id, commandId);
      if (retryAt !== undefined && !Number.isFinite(Date.parse(retryAt))) throw new CommandError('invalid_input', 'Invalid interpretation retry time.');
      if (retryAt || this.get(commandId)?.retryAt) this.change(commandId, { retryAt });
      return { ...job, attemptId: request.id, request, retryAt };
    })();
  }
  commit(commandId: string, attemptId: string, raw: unknown, proposedKnowledge?: unknown, recallUse?: RecallUse): Handling {
    return this.db.transaction(() => {
      const proposal = JSON.stringify(recallUse ? { consequences: raw, knowledge: proposedKnowledge, recall: recallUse } : proposedKnowledge === undefined ? raw : { consequences: raw, knowledge: proposedKnowledge });
      const stored = this.db.prepare('SELECT status,proposal FROM interpretation_attempt WHERE attempt_id=? AND command_id=?').get(attemptId, commandId) as { status: string; proposal: string | null } | undefined;
      if (stored?.status === 'committed') {
        if (stored.proposal !== proposal) throw new CommandError('conflict', 'That interpretation already committed different consequences.');
        return this.get(commandId)!;
      }
      const job = this.next();
      if (!job || job.commandId !== commandId || job.attemptId !== attemptId || !job.request || stored?.status !== 'prepared') throw new CommandError('conflict', 'The interpretation is no longer current.');
      const consequences = parseConsequences(raw, job.content), taskIds: string[] = [];
      const recallIds = this.recall?.answer({ commandId, ...(job.targetId ? { taskId: job.targetId } : {}) }, recallUse) ?? [];
      const source = this.db.prepare('SELECT record_id AS id FROM knowledge_revision WHERE revision_id=?').get(job.sourceRevisionId) as { id: string };
      const structured = interpretKnowledge(proposedKnowledge, consequences, { recordId: source.id, revisionId: job.sourceRevisionId, text: job.content });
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
          this.work.validateOwnerCoordination(item.coordinateWith ?? []);
          taskId = randomUUID();
          this.work.apply({ kind: 'start', commandId: randomUUID(), taskId, sourceCommandId: commandId, goal: item.goal, model: job.request.model });
          if(item.contextFrom)this.work.inheritContext(taskId,item.contextFrom.taskId,item.contextFrom.revision);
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
          else if (item.kind === 'resume') this.work.apply({ kind: item.kind, commandId: randomUUID(), taskId: item.taskId, revision: revision!, model: job.request.model });
          else if (item.kind === 'stop' || item.kind === 'pause') this.work.apply({ kind: item.kind, commandId: randomUUID(), taskId: item.taskId, revision: revision! });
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
      return this.change(commandId, { recallIds, status: consequences.some(item => item.kind === 'clarify' || item.kind === 'hold') ? 'needs_input' : 'handled', consequences, taskIds: [...new Set(taskIds)], followThroughEligible: [...new Set(taskIds)],
        knowledgeIds: changes.map(change => change.recordId), error: undefined, retryAt: undefined } as Partial<FollowThroughHandling>);
    })();
  }
}

export type InterpretationMethod = keyof InterpretationStore;
export type InterpretationRequest = { [K in InterpretationMethod]: { method: K; args: Parameters<InterpretationStore[K]> } }[InterpretationMethod];
export function executeInterpretation(store: InterpretationStore, request: InterpretationRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
