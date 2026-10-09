import type Database from 'better-sqlite3';
import type { KnowledgeStore } from './store.ts';
import { SqlStatements } from '../statements.ts';

export type KnowledgeRef = { recordId: string; revisionId: string };
export type ReferenceCandidate = { record: NonNullable<ReturnType<KnowledgeStore['reference']>>;
  reasons: ('instruction' | 'direct' | 'related')[]; requiredBy: string[] };
type Neighbor = KnowledgeRef & { role: string; outbound: number };

function eligibilitySql(checkDependencies: boolean) { return `SELECT k.record_id AS recordId,r.revision_id AS revisionId,k.kind,CASE WHEN k.kind<>'source' THEN p.inline_text END AS body
  FROM knowledge_record k JOIN knowledge_revision r ON r.revision_id=k.current_revision_id AND r.record_id=k.record_id
    JOIN payload p ON p.payload_id=r.content_payload_id
  WHERE k.deleted_at IS NULL AND p.deleted_at IS NULL AND r.status<>'superseded' AND k.record_id NOT IN (SELECT record_id FROM knowledge_sync_uncertain) AND (r.valid_from IS NULL OR r.valid_from<=@at)
    AND (r.valid_until IS NULL OR r.valid_until>@at) ${checkDependencies ? 'AND r.revision_id NOT IN (SELECT revision_id FROM knowledge_inaccessible)' : ''}
    AND CASE WHEN k.kind IN ('statement','relationship') AND json_extract(p.inline_text,'$.scope.basis')='explicit' THEN
      (json_type(p.inline_text,'$.scope.targets.taskIds') IS NULL OR @taskId IS NULL OR EXISTS(SELECT 1 FROM json_each(p.inline_text,'$.scope.targets.taskIds') WHERE value=@taskId))
      AND (json_type(p.inline_text,'$.scope.targets.applications') IS NULL OR @application IS NULL OR EXISTS(SELECT 1 FROM json_each(p.inline_text,'$.scope.targets.applications') WHERE value=@application))
      ELSE 1 END`; }
export const eligibleKnowledge = eligibilitySql(true);
// Reference reads check only their actual dependencies through KnowledgeStore.reference.
export const referenceEligibility = eligibilitySql(false);

/** Reference selection and required graph closure share the same eligibility rules as retrieval. */
export class CandidateIndex {
  private readonly statements: SqlStatements;
  private readonly lookups = new Map<string, (KnowledgeRef & { kind: string }) | undefined>();
  private readonly adjacency = new Map<string, Neighbor[]>();
  constructor(db: Database.Database, private readonly knowledge: Pick<KnowledgeStore, 'reference'>,
    private readonly filters: { at: string; taskId: string | null; application: string | null }) { this.statements = new SqlStatements(db); }
  get eligibleCount() {
    return (this.statements.prepare(`WITH eligible AS (${eligibleKnowledge}) SELECT count(*) AS n FROM eligible`)
      .get(this.filters) as { n: number }).n;
  }
  resolve(recordId: string) {
    if (!this.lookups.has(recordId)) {
      const ref = this.statements.prepare(`WITH eligible AS (${referenceEligibility}) SELECT recordId,revisionId,kind FROM eligible WHERE recordId=@recordId`)
        .get({ ...this.filters, recordId }) as (KnowledgeRef & { kind: string }) | undefined;
      this.lookups.set(recordId, ref && this.knowledge.reference(ref.recordId, ref.revisionId) ? ref : undefined);
    }
    return this.lookups.get(recordId);
  }
  seeds(directIds: string[]) {
    const guidance = this.statements.prepare(`WITH eligible AS (${referenceEligibility}) SELECT recordId,revisionId FROM eligible
      WHERE kind='statement' AND json_extract(body,'$.mode')='instruction' AND json_extract(body,'$.uncertainty')='asserted'`).all(this.filters) as KnowledgeRef[];
    const selected = new Map<string, { ref: KnowledgeRef; reasons: ReferenceCandidate['reasons'] }>();
    for (const id of directIds) { const ref = this.resolve(id); if (ref) selected.set(id, { ref, reasons: ['direct'] }); }
    for (const ref of guidance) {
      if (!this.resolve(ref.recordId)) continue;
      const item = selected.get(ref.recordId) ?? { ref, reasons: [] };
      item.reasons.push('instruction'); selected.set(ref.recordId, item);
    }
    return [...selected.values()];
  }
  neighbors(ref: KnowledgeRef) {
    let rows = this.adjacency.get(ref.revisionId);
    if (!rows) {
      rows = this.statements.prepare(`SELECT k.record_id AS recordId,k.current_revision_id AS revisionId,l.role,l.owner_revision_id=@revision AS outbound FROM knowledge_link l
        JOIN knowledge_record k ON k.record_id=CASE WHEN l.owner_revision_id=@revision THEN l.target_record_id ELSE (SELECT record_id FROM knowledge_revision WHERE revision_id=l.owner_revision_id) END
        WHERE l.owner_revision_id=@revision OR l.target_record_id=@record AND EXISTS (
          SELECT 1 FROM knowledge_revision owner_revision JOIN knowledge_record owner ON owner.record_id=owner_revision.record_id
          WHERE owner_revision.revision_id=l.owner_revision_id AND owner.current_revision_id=l.owner_revision_id AND owner.deleted_at IS NULL)
        ORDER BY CASE l.role WHEN 'challenges' THEN 0 WHEN 'qualifies' THEN 1 WHEN 'derived_from' THEN 2 WHEN 'supersedes' THEN 3 ELSE 4 END,k.record_id`).all({ revision: ref.revisionId, record: ref.recordId }) as Neighbor[];
      this.adjacency.set(ref.revisionId, rows);
    }
    return rows;
  }
  required(seeds: KnowledgeRef[]) {
    const queue = seeds.map(ref => ({ ref, root: ref.recordId })), visited = new Set<string>();
    const result = new Map<string, { ref: KnowledgeRef; requiredBy: Set<string> }>();
    for (let index = 0; index < queue.length; index++) {
      const { ref, root } = queue[index]!;
      const key = `${ref.recordId}:${root}`;
      if (visited.has(key)) continue;
      visited.add(key);
      for (const neighbor of this.neighbors(ref)) {
        if (!['challenges', 'qualifies', 'derived_from', 'supports', 'supersedes'].includes(neighbor.role)
          || ['derived_from', 'supports'].includes(neighbor.role) && !neighbor.outbound) continue;
        if (!this.resolve(neighbor.recordId)) {
          if (neighbor.role === 'supersedes' && neighbor.outbound && this.knowledge.reference(neighbor.recordId, neighbor.revisionId)?.status === 'superseded') queue.push({ ref: neighbor, root });
          continue;
        }
        const item = result.get(neighbor.recordId) ?? { ref: neighbor, requiredBy: new Set<string>() };
        item.requiredBy.add(root); result.set(neighbor.recordId, item); queue.push({ ref: neighbor, root });
      }
    }
    return [...result.values()].map(item => ({ ref: item.ref, requiredBy: [...item.requiredBy] }));
  }
  references(directIds: string[]) {
    const seeds = this.seeds(directIds), selected = new Map<string, ReferenceCandidate>();
    for (const { ref, reasons } of seeds) {
      const record = this.knowledge.reference(ref.recordId, ref.revisionId);
      if (record) selected.set(ref.recordId, { record, reasons, requiredBy: [] });
    }
    for (const { ref, requiredBy } of this.required(seeds.map(item => item.ref))) {
      const record = selected.get(ref.recordId)?.record ?? this.knowledge.reference(ref.recordId, ref.revisionId);
      if (record) selected.set(ref.recordId, { record, reasons: selected.get(ref.recordId)?.reasons ?? ['related'], requiredBy });
    }
    return [...selected.values()];
  }
}
