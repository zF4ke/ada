import type Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import Ajv from 'ajv';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { memoryInsightPageSize, type MemoryInsight, type MemoryInsightPage } from '../../../../packages/protocol/src/memory-insights.ts';
import type { KnowledgeStore } from './store.ts';
import type { KnowledgeContext } from './activation.ts';
import type { WorkStore } from '../work/store.ts';
import type { TaskClaim } from '../../../../packages/protocol/src/work.ts';

const uuid = { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' };
export const memoryInsightSchema = { type: 'object', additionalProperties: false, properties: {
  kind: { enum: ['contradiction', 'question', 'connection'] }, text: { type: 'string', minLength: 1, maxLength: 4000 },
  evidence: { type: 'array', minItems: 1, maxItems: 20, items: { type: 'object', additionalProperties: false,
    properties: { recordId: uuid, revisionId: uuid }, required: ['recordId', 'revisionId'] } },
  triggerRecordIds: { type: 'array', minItems: 1, maxItems: 20, uniqueItems: true, items: uuid },
}, required: ['kind', 'text', 'evidence', 'triggerRecordIds'] };
type Report = Pick<MemoryInsight, 'kind' | 'text' | 'evidence' | 'triggerRecordIds'>;
const validate = new Ajv({ strict: true }).compile(memoryInsightSchema);
export function validateMemoryInsight(value: unknown): asserts value is Report {
  if (!validate(value)) throw new CommandError('invalid_input', 'Report an insight with current evidence and triggering record identities.');
}
const id = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

/** Review findings are Ada's observations, never fabricated owner messages or instructions. */
export class MemoryInsights {
  constructor(private readonly db: Database.Database, private readonly knowledge: KnowledgeStore,
    private readonly context: KnowledgeContext, private readonly work: WorkStore) {}
  report(claim: TaskClaim, attemptId: string) {
    return this.db.transaction(() => {
      const attempt = this.work.attempt(attemptId), task = this.work.task(claim.taskId);
      if (!attempt || attempt.taskId !== claim.taskId || attempt.adapter !== 'report_memory_insight' || task?.purpose !== 'memory-review')
        throw new CommandError('invalid_input', 'Only admitted memory review operations can report an insight.');
      if (attempt.outcome !== 'pending') return attempt;
      validateMemoryInsight(attempt.request);
      const request = attempt.request, activation = this.context.current(claim.taskId);
      if (!activation) throw new CommandError('context_stale', 'Select current evidence before reporting an insight.');
      this.context.assert(claim.taskId, activation.id);
      const selected = new Set([...activation.records, ...activation.evidence].map(record => record.revisionId));
      const row = this.db.prepare('SELECT seeds FROM memory_review_job WHERE task_id=?').get(claim.taskId) as { seeds: string } | undefined;
      const seeds = new Set((row ? JSON.parse(row.seeds) as { recordId: string }[] : []).map(seed => seed.recordId));
      if (request.triggerRecordIds.some(recordId => !seeds.has(recordId)))
        throw new CommandError('invalid_input', 'An insight must identify the actual triggering records in this review batch.');
      if (new Set(request.evidence.map(ref => ref.recordId)).size !== request.evidence.length)
        throw new CommandError('invalid_input', 'Cite each evidence record once.');
      const references = request.evidence.map(ref => {
        const record = this.knowledge.inspect(ref.recordId);
        if (!record || record.revisionId !== ref.revisionId || record.needsReview || ['superseded', 'deleted'].includes(record.status ?? 'current') || !selected.has(ref.revisionId))
          throw new CommandError('context_stale', 'Insight evidence changed or was not selected. Inspect and select current evidence first.');
        return record;
      });
      const ancestry = this.db.prepare(`WITH RECURSIVE evidence(id) AS (
        SELECT ? UNION SELECT l.target_revision_id FROM knowledge_link l JOIN evidence e ON l.owner_revision_id=e.id WHERE l.role='derived_from'
      ) SELECT r.record_id AS id FROM evidence e JOIN knowledge_revision r ON r.revision_id=e.id`);
      for (const trigger of request.triggerRecordIds) if (!references.some(record =>
        (ancestry.all(record.revisionId) as { id: string }[]).some(ref => ref.id === trigger)))
        throw new CommandError('invalid_input', 'Cited evidence must connect to every reported review trigger.');
      const triggers = request.triggerRecordIds.map(recordId => {
        const record = this.knowledge.inspect(recordId);
        if (!record || record.needsReview || ['superseded', 'deleted'].includes(record.status ?? 'current')) throw new CommandError('context_stale', 'The triggering evidence is no longer current.');
        return { recordId, revisionId: record.revisionId };
      });
      const fingerprint = createHash('sha256').update(JSON.stringify({ kind: request.kind,
        text: request.text.trim().replace(/\s+/gu, ' ').toLowerCase(),
        evidence: [...request.evidence].sort((a, b) => a.recordId.localeCompare(b.recordId)),
        triggers: [...request.triggerRecordIds].sort() })).digest('hex');
      this.work.markSent(claim, attemptId);
      const previous = this.db.prepare('SELECT insight_id AS id FROM memory_insight WHERE fingerprint=?').get(fingerprint) as { id: string } | undefined;
      const insightId = previous?.id ?? randomUUID();
      if (!previous) {
        this.db.prepare('INSERT INTO memory_insight(insight_id,task_id,kind,text,fingerprint,created_at) VALUES(?,?,?,?,?,?)')
          .run(insightId, claim.taskId, request.kind, request.text.trim(), fingerprint, new Date().toISOString());
        for (const [role, refs] of [['evidence', request.evidence], ['trigger', triggers]] as const)
          for (const ref of refs) this.db.prepare('INSERT INTO memory_insight_reference VALUES(?,?,?,?)').run(insightId, role, ref.recordId, ref.revisionId);
      }
      return this.work.observe({ id: randomUUID(), attemptId, outcome: 'succeeded', released: true, result: { insightId, created: !previous } });
    })();
  }
  page(clientId: string, kind: 'notified' | 'dismissed' = 'dismissed', after = 0): MemoryInsightPage {
    if (!id.test(clientId) || !['notified', 'dismissed'].includes(kind) || !Number.isSafeInteger(after) || after < 0)
      throw new CommandError('invalid_input', 'Invalid insight page.');
    const rows = this.db.prepare(`SELECT sequence,insight_id AS id,task_id AS taskId,kind,text,created_at AS createdAt FROM memory_insight i
      WHERE sequence>? AND NOT EXISTS(SELECT 1 FROM memory_insight_receipt r WHERE r.insight_id=i.insight_id AND r.client_id=? AND r.kind IN (?,'dismissed'))
      AND NOT EXISTS(SELECT 1 FROM memory_insight_reference r JOIN knowledge_record k USING(record_id)
        JOIN knowledge_revision v ON v.revision_id=k.current_revision_id
        WHERE r.insight_id=i.insight_id AND (k.deleted_at IS NOT NULL OR k.current_revision_id<>r.revision_id OR v.status IN ('superseded','deleted')
          OR EXISTS(SELECT 1 FROM knowledge_review q WHERE q.record_id=k.record_id AND q.revision_id=k.current_revision_id AND q.reason='evidence-changed' AND q.state<>'complete')
          OR EXISTS(SELECT 1 FROM knowledge_sync_conflict c WHERE c.record_id=k.record_id)))
      ORDER BY sequence LIMIT ?`).all(after, clientId, kind, memoryInsightPageSize + 1) as (Omit<MemoryInsight, 'evidence' | 'triggerRecordIds'> & { sequence: number })[];
    const items = rows.slice(0, memoryInsightPageSize).map(({ sequence: _sequence, ...row }) => {
      const refs = this.db.prepare('SELECT role,record_id AS recordId,revision_id AS revisionId FROM memory_insight_reference WHERE insight_id=? ORDER BY record_id')
        .all(row.id) as { role: string; recordId: string; revisionId: string }[];
      return { ...row, evidence: refs.filter(ref => ref.role === 'evidence').map(({ role: _role, ...ref }) => ref),
        triggerRecordIds: refs.filter(ref => ref.role === 'trigger').map(ref => ref.recordId) };
    });
    return { items, nextCursor: rows.length > memoryInsightPageSize ? rows[memoryInsightPageSize - 1]!.sequence : null };
  }
  acknowledge(clientId: string, insightId: string, kind: 'notified' | 'dismissed') {
    if (!id.test(clientId) || !id.test(insightId) || !['notified', 'dismissed'].includes(kind)) throw new CommandError('invalid_input', 'Invalid insight receipt.');
    this.db.prepare('INSERT OR IGNORE INTO memory_insight_receipt SELECT insight_id,?,?,? FROM memory_insight WHERE insight_id=?')
      .run(clientId, kind, new Date().toISOString(), insightId);
    return { acknowledged: insightId };
  }
  recent(taskId?: string): MemoryInsight[] {
    const row = taskId ? this.db.prepare('SELECT seeds FROM memory_review_job WHERE task_id=?').get(taskId) as { seeds: string } | undefined : undefined;
    const seeds = taskId ? (row ? JSON.parse(row.seeds) as { recordId: string }[] : []).map(seed => seed.recordId) : [];
    const rows = this.db.prepare(`SELECT insight_id AS id,task_id AS taskId,kind,text,created_at AS createdAt FROM memory_insight i
      WHERE (?=0 OR EXISTS(SELECT 1 FROM memory_insight_reference r WHERE r.insight_id=i.insight_id AND r.role='trigger' AND r.record_id IN (SELECT value FROM json_each(?))))
      ORDER BY sequence DESC LIMIT 20`).all(Number(Boolean(taskId)), JSON.stringify(seeds)) as Omit<MemoryInsight, 'evidence' | 'triggerRecordIds'>[];
    return rows.flatMap(row => {
      const refs = this.db.prepare('SELECT role,record_id AS recordId,revision_id AS revisionId FROM memory_insight_reference WHERE insight_id=? ORDER BY record_id')
        .all(row.id) as { role: string; recordId: string; revisionId: string }[];
      if (refs.some(ref => {
        const record = this.knowledge.inspect(ref.recordId);
        return !record || record.revisionId !== ref.revisionId || record.needsReview || ['superseded', 'deleted'].includes(record.status ?? 'current');
      })) return [];
      return [{ ...row, evidence: refs.filter(ref => ref.role === 'evidence').map(({ role: _role, ...ref }) => ref), triggerRecordIds: refs.filter(ref => ref.role === 'trigger').map(ref => ref.recordId) }];
    });
  }
}
export type InsightMethod = keyof MemoryInsights;
export type InsightRequest = { [K in InsightMethod]: { method: K; args: Parameters<MemoryInsights[K]> } }[InsightMethod];
export function executeInsight(store: MemoryInsights, request: InsightRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
