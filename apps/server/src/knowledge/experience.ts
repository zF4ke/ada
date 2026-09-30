import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { Task } from '../../../../packages/protocol/src/work.ts';
import type { KnowledgeLink } from '../../../../packages/protocol/src/knowledge.ts';
import type { KnowledgeStore } from './store.ts';
import { CommandError } from '../../../../packages/protocol/src/index.ts';

/** Records observed execution separately from later judgments about usefulness or causal credit. */
export class KnowledgeExperience {
  constructor(private readonly db: Database.Database, private readonly knowledge: KnowledgeStore) {}
  capture(task: Task) {
    if (task.purpose === 'memory-review') return undefined;
    const prior = this.db.prepare('SELECT record_id AS id FROM task_experience WHERE task_id=?').get(task.id) as { id: string } | undefined;
    if (prior) return this.knowledge.inspect(prior.id);
    if (!['completed', 'failed'].includes(task.status)) throw new CommandError('invalid_input', 'The task has no terminal observation.');
    const outcomes = this.db.prepare(`SELECT a.outcome,count(*) AS count FROM operation_attempt a JOIN operation o USING(operation_id)
      WHERE o.task_id=? AND o.adapter<>'model' GROUP BY a.outcome ORDER BY a.outcome`).all(task.id);
    const observed = this.db.prepare(`SELECT a.attempt_id AS id FROM operation_attempt a JOIN operation o USING(operation_id)
      WHERE o.task_id=? AND o.adapter<>'model' AND a.outcome NOT IN ('pending','uncertain') ORDER BY a.rowid DESC LIMIT 64`).all(task.id) as { id: string }[];
    const source = this.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: {
      kind: 'source', origin: 'observation', occurredAt: task.updatedAt, external: { namespace: 'ada/task-outcome', id: task.id },
      text: JSON.stringify({ taskId: task.id, goal: task.goal, recordedStatus: task.status, taskRevision: task.revision, operationOutcomes: outcomes,
        journal: { taskId: task.id, tool: 'inspect_task_experience' },
        qualification: 'Recorded task status and tool outcomes are observations. They do not establish owner approval, task quality, or causal credit for selected knowledge.' }),
    } });
    const links: KnowledgeLink[] = [{ role: 'derived_from', recordId: source.recordId, revisionId: source.revisionId },
      { role: 'outcome', recordId: source.recordId, revisionId: source.revisionId }];
    if (task.sourceCommandId) {
      const original = this.knowledge.input(task.sourceCommandId)?.source;
      if (original) links.push({ role: 'related', recordId: original.recordId, revisionId: original.revisionId });
    }
    const record = this.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [{ recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null,
      content: { kind: 'experience', taskId: task.id, summary: `Task recorded as ${task.status}: ${task.goal.slice(0, 16_000)}`, attempts: observed.map(item => item.id), attribution: 'unassessed' }, links }] })[0]!;
    this.db.prepare('INSERT INTO task_experience VALUES(?,?,?,?,?)').run(task.id, record.recordId, source.recordId, source.revisionId, task.revision);
    return record;
  }
  inspect(taskId: string, after = 0, limit = 25) {
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new CommandError('invalid_input', 'Invalid experience page.');
    const ref = this.db.prepare('SELECT record_id AS id FROM task_experience WHERE task_id=?').get(taskId) as { id: string } | undefined;
    const experience = ref ? this.knowledge.inspect(ref.id) : undefined;
    // Do not reconstruct a deleted experience through its task journal.
    if (ref && !experience) return { unavailable: true as const };
    const task = this.db.prepare('SELECT task_id AS id,goal,status,intent,revision FROM task WHERE task_id=?').get(taskId);
    if (!task) return { unavailable: true as const };
    const rows = this.db.prepare(`SELECT a.rowid AS cursor,a.attempt_id AS attemptId,o.operation_id AS operationId,o.adapter,a.outcome,a.released,
      a.admitted_at AS admittedAt,a.ended_at AS endedAt,o.activation_id AS activationId FROM operation_attempt a JOIN operation o USING(operation_id)
      WHERE o.task_id=? AND o.adapter<>'model' AND a.rowid>? ORDER BY a.rowid LIMIT ?`).all(taskId, after, limit + 1) as
      { cursor: number; attemptId: string; operationId: string; adapter: string; outcome: string; released: number; admittedAt: string; endedAt: string | null; activationId: string | null }[];
    const page = rows.slice(0, limit);
    const activations = [...new Set(page.map(row => row.activationId).filter(value => value !== null))];
    const exposure = this.db.prepare(`SELECT activation_id AS activationId,record_id AS recordId,revision_id AS revisionId,purpose
      FROM activation_selection WHERE activation_id IN (SELECT value FROM json_each(?)) ORDER BY activation_id,record_id`).all(JSON.stringify(activations)) as
      { activationId: string; recordId: string; revisionId: string; purpose: string }[];
    const accessible = exposure.filter(item => this.knowledge.inspect(item.recordId, item.revisionId));
    return { task, experience: experience ?? null, observations: page.map(row => ({ ...row, released: Boolean(row.released) })),
      exposure: accessible, withheldExposure: exposure.length - accessible.length,
      nextCursor: rows.length > limit ? page.at(-1)!.cursor : null,
      qualification: 'Exposure identifies context available at dispatch, not proof of use or benefit. Inspect supporting sources and later feedback before assigning credit.' };
  }
  evidence(recordId: string) {
    const record = this.knowledge.inspect(recordId);
    if (!record) return { unavailable: true as const };
    const summarize = (role: KnowledgeLink['role']) => {
      const claims = record.links.filter(link => link.role === role).map(link => {
        const target = this.knowledge.inspect(link.recordId, link.revisionId);
        if (!target) return undefined;
        const sources = this.knowledge.lineage(target.recordId, target.revisionId);
        return { recordId: target.recordId, revisionId: target.revisionId,
          taskId: target.content.kind === 'experience' ? target.content.taskId : null,
          attribution: target.content.kind === 'experience' ? target.content.attribution : null,
          sources: sources.map(source => ({ recordId: source.recordId, revisionId: source.revisionId, origin: source.origin })) };
      }).filter(item => item !== undefined);
      return { claims, distinctSourceIds: [...new Set(claims.flatMap(claim => claim.sources.map(source => source.recordId)))],
        distinctTaskIds: [...new Set(claims.map(claim => claim.taskId).filter(id => id !== null))] };
    };
    return { recordId, revisionId: record.revisionId, supporting: summarize('supports'), challenging: summarize('challenges'), feedback: summarize('feedback'),
      qualification: 'Repeated interpretations and revisions of one source are not independent evidence. Distinct source or task identities do not by themselves establish independence, causation, truth, or transfer.' };
  }
}
export type ExperienceMethod = keyof KnowledgeExperience;
export type ExperienceRequest = { [K in ExperienceMethod]: { method: K; args: Parameters<KnowledgeExperience[K]> } }[ExperienceMethod];
export function executeExperience(store: KnowledgeExperience, request: ExperienceRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
