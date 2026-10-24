import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { KnowledgeStore } from './store.ts';
import type { WorkStore } from '../work/store.ts';
import { ReviewPolicy, reviewScheduling } from './review-policy.ts';
import { revisitSeeds } from './review-revisit.ts';
import { presentTask } from '../work/presentation.ts';
import { memoryReviewActivity } from './usage.ts';
import type { MemoryReviewConfiguration, MemoryReviewSeed } from '../../../../packages/protocol/src/memory-reviews.ts';

export const memoryReviewAdapters = new Set(['model', 'select_knowledge', 'search_knowledge', 'inspect_knowledge',
  'inspect_knowledge_evidence', 'inspect_task_experience', 'inspect_knowledge_processing', 'revise_knowledge',
  'consolidate_knowledge', 'report_memory_insight', 'read_task_history', 'compact_task_context', 'finish_task']);
type Seed = MemoryReviewSeed;

/** Create bounded, durable review work from new evidence, without turning its contents into commands. */
export class MemoryReviewJobs {
  constructor(private readonly db: Database.Database, private readonly knowledge: KnowledgeStore, private readonly work: WorkStore) {}
  configure(configuration: MemoryReviewConfiguration) {
    if (!configuration || typeof configuration !== 'object' || Array.isArray(configuration) || !Object.keys(configuration).length || Object.keys(configuration).some(key => !['enabled', 'policy'].includes(key))) throw new CommandError('invalid_input', 'Choose memory review settings.');
    return this.db.transaction(() => {
      if (configuration.policy !== undefined) new ReviewPolicy(this.db).configure(configuration.policy);
      return configuration.enabled === undefined ? this.state() : this.setEnabled(configuration.enabled);
    })();
  }
  setEnabled(enabled: boolean) {
    if (typeof enabled !== 'boolean') throw new CommandError('invalid_input', 'Choose whether automatic memory review is enabled.');
    return this.db.transaction(() => {
    this.db.prepare('UPDATE memory_review_cursor SET enabled=? WHERE id=1').run(Number(enabled));
    if (!enabled) for (const row of this.db.prepare("SELECT task_id AS id FROM task WHERE purpose='memory-review' AND intent='run' AND status NOT IN ('completed','failed','stopped')").all() as { id: string }[]) {
      const task = this.work.task(row.id)!, paused = this.work.apply({ kind: 'pause', commandId: randomUUID(), taskId: task.id, revision: task.revision })[0]!;
      this.db.prepare('UPDATE memory_review_job SET paused_revision=? WHERE task_id=?').run(paused.revision, task.id);
    }
    if (enabled) for (const row of this.db.prepare('SELECT task_id AS id,paused_revision AS revision FROM memory_review_job WHERE paused_revision IS NOT NULL').all() as { id: string; revision: number }[]) {
      const task = this.work.task(row.id)!;
      if (task.intent === 'pause') {
        try {
          const revision = this.work.rebaseProgress(task.id, row.revision);
          this.work.apply({ kind: 'resume', commandId: randomUUID(), taskId: task.id, revision });
        } catch (error) { if (!(error instanceof CommandError) || error.code !== 'conflict') throw error; }
      }
      this.db.prepare('UPDATE memory_review_job SET paused_revision=NULL WHERE task_id=?').run(task.id);
    }
    return this.state();
    })();
  }
  state(before?: number) {
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) throw new CommandError('invalid_input', 'Invalid memory review page.');
    const cursor = this.db.prepare('SELECT enabled,sequence FROM memory_review_cursor WHERE id=1').get() as { enabled: number; sequence: number };
    const rows = this.db.prepare(`SELECT j.rowid AS cursor,j.job_id AS id,j.task_id AS taskId,j.trigger_sequence AS triggerSequence,j.seeds,j.created_at AS createdAt
      FROM memory_review_job j WHERE (? IS NULL OR j.rowid<?) ORDER BY j.rowid DESC LIMIT 21`).all(before ?? null, before ?? null) as
      { cursor: number; id: string; taskId: string; triggerSequence: number; seeds: string; createdAt: string }[];
    return { enabled: Boolean(cursor.enabled), sequence: cursor.sequence, policy: new ReviewPolicy(this.db).read().policy, cadence: new ReviewPolicy(this.db).cadence(Boolean(cursor.enabled)), activity: before === undefined ? memoryReviewActivity(this.db) : undefined,
      jobs: rows.slice(0, 20).map(row => {
        const task = this.work.task(row.taskId);
        return { ...row, seeds: JSON.parse(row.seeds) as Seed[], task: task ? presentTask(task) : undefined, budget: this.work.reviewBudget(row.taskId) ?? undefined };
      }),
      nextCursor: rows.length > 20 ? rows[19]!.cursor : null };
  }
  /** Polling applies quiet-time deadlines; explicit scheduling remains available for storage fixtures. */
  poll(model: string, now = Date.now()) { return this.schedule(model, now); }
  schedule(model: string, now?: number) {
    if (!model) return undefined;
    return this.db.transaction(() => {
      const cursor = this.db.prepare('SELECT enabled,sequence FROM memory_review_cursor WHERE id=1').get() as { enabled: number; sequence: number };
      if (!cursor.enabled) return undefined;
      const policy = new ReviewPolicy(this.db), settings = policy.read();
      // An indexed sequence window avoids repeated scans of prior history. Each review has at most twenty triggers.
      const rows = this.db.prepare(`SELECT sequence,cause_id AS cause FROM memory_change WHERE sequence>? ORDER BY sequence LIMIT 20`).all(cursor.sequence) as { sequence: number; cause: string }[];
      const seeds: Seed[] = [];
      for (const row of rows) {
        if (this.db.prepare(`SELECT 1 FROM operation_attempt a JOIN operation o USING(operation_id) JOIN task t USING(task_id)
          WHERE a.attempt_id=? AND t.purpose='memory-review'
          UNION SELECT 1 FROM operation o JOIN task t USING(task_id) WHERE o.operation_id=? AND t.purpose='memory-review'`).get(row.cause, row.cause)) continue;
        const refs = this.db.prepare('SELECT record_id AS recordId,revision_id AS revisionId FROM knowledge_change_record WHERE change_sequence=?').all(row.sequence) as { recordId: string; revisionId: string }[];
        for (const ref of refs) {
          this.db.prepare('DELETE FROM memory_review_pending WHERE record_id=? AND revision_id<>?').run(ref.recordId, ref.revisionId);
          const record = this.knowledge.inspect(ref.recordId);
          if (!record?.current || record.revisionId !== ref.revisionId) continue;
          const content = record.content;
          let reason: Seed['reason'] | undefined;
          if (content.kind === 'source') {
            if (record.number > 1 && ['owner', 'import'].includes(content.origin)) reason = 'changed-source';
            else if (content.origin === 'import') reason = 'import';
            else if (content.origin === 'owner') reason = 'new-source';
            else if (content.external?.namespace === 'ada/task-outcome') reason = 'outcome';
          } else if (record.links.some(link => ['feedback', 'challenges'].includes(link.role))) reason = 'feedback';
          if (!reason) continue;
          this.db.prepare('INSERT OR IGNORE INTO memory_review_pending VALUES(?,?,?,?)').run(ref.revisionId, ref.recordId, row.sequence, reason);
        }
      }
      if (rows.length) this.db.prepare('UPDATE memory_review_cursor SET sequence=? WHERE id=1').run(rows.at(-1)!.sequence);
      if (now !== undefined && (policy.ownerActive() || now < policy.deadline())) return undefined;
      const active = this.db.prepare("SELECT task_id AS id,status FROM task WHERE purpose='memory-review' AND status NOT IN ('completed','failed','stopped') LIMIT 1").get() as { id: string; status: string } | undefined;
      if (active) return now !== undefined && active.status === 'ready' ? this.work.task(active.id) : undefined;
      const pending = this.db.prepare(`SELECT p.record_id AS recordId,p.revision_id AS revisionId,p.sequence,p.reason FROM memory_review_pending p
        JOIN knowledge_record k ON k.record_id=p.record_id AND k.current_revision_id=p.revision_id AND k.deleted_at IS NULL
        WHERE NOT EXISTS(SELECT 1 FROM source_import_item i JOIN source_import s USING(import_id) WHERE i.record_id=p.record_id AND s.complete=0)
        ORDER BY CASE p.reason WHEN 'feedback' THEN 0 WHEN 'outcome' THEN 1 ELSE 2 END,p.sequence,p.revision_id LIMIT ?`).all(settings.policy.maxTriggers) as Omit<Seed, 'text'>[];
      for (const ref of pending) {
        const record = this.knowledge.inspect(ref.recordId);
        if (!record?.current) continue;
        const content = record.content;
        seeds.push({ ...ref, text: content.kind === 'source' ? content.text.slice(0, reviewScheduling.sourcePreviewCharacters) : 'text' in content ? String(content.text).slice(0, reviewScheduling.sourcePreviewCharacters) : JSON.stringify(content).slice(0, reviewScheduling.sourcePreviewCharacters) });
      }
      const revisiting = !seeds.length && now !== undefined && now >= Date.parse(settings.nextRevisitAt);
      if (revisiting) {
        seeds.push(...revisitSeeds(this.db, this.knowledge, settings.policy.maxTriggers));
        if (!seeds.length) policy.started([], now!, true);
      }
      if (!seeds.length) return undefined;
      const id = randomUUID(), taskId = randomUUID();
      const task = this.work.apply({ kind: 'start', commandId: id, taskId, model,
        goal: `Review this bounded batch of memory evidence. Revisit seeds are retained evidence, not new observations.\n${JSON.stringify(seeds)}` }, 'memory-review')[0]!;
      this.db.prepare('INSERT INTO memory_review_job(job_id,task_id,trigger_sequence,seeds,created_at) VALUES(?,?,?,?,?)').run(id, taskId, Math.max(...seeds.map(seed => seed.sequence)), JSON.stringify(seeds), new Date().toISOString());
      for (const seed of seeds) this.db.prepare('DELETE FROM memory_review_pending WHERE revision_id=?').run(seed.revisionId);
      policy.started(seeds, now ?? Date.now(), revisiting);
      return task;
    })();
  }
  seeds(taskId: string): Seed[] {
    const row = this.db.prepare('SELECT seeds FROM memory_review_job WHERE task_id=?').get(taskId) as { seeds: string } | undefined;
    return row ? JSON.parse(row.seeds) as Seed[] : [];
  }
}

export type ReviewMethod = keyof MemoryReviewJobs;
export type ReviewRequest = { [K in ReviewMethod]: { method: K; args: Parameters<MemoryReviewJobs[K]> } }[ReviewMethod];
export function executeReview(store: MemoryReviewJobs, request: ReviewRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
