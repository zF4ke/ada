import type Database from 'better-sqlite3';
import type { MemoryReviewSeed } from '../../../../packages/protocol/src/memory-reviews.ts';
import type { KnowledgeStore } from './store.ts';
import { reviewScheduling } from './review-policy.ts';

/** Rotate current evidence fairly; reviewing our own generated revisions is not new evidence. */
export function revisitSeeds(db: Database.Database, knowledge: KnowledgeStore, limit: number): MemoryReviewSeed[] {
  const seeds: MemoryReviewSeed[] = [];
  const candidates = db.prepare(`SELECT k.record_id AS recordId,k.current_revision_id AS revisionId,coalesce(max(c.sequence),0) AS sequence
    FROM knowledge_record k LEFT JOIN memory_review_visit v USING(record_id)
    LEFT JOIN knowledge_change_record r ON r.record_id=k.record_id AND r.revision_id=k.current_revision_id
    LEFT JOIN memory_change c ON c.sequence=r.change_sequence
    WHERE k.deleted_at IS NULL AND k.current_revision_id IS NOT NULL
    AND NOT EXISTS(SELECT 1 FROM source_import_item i JOIN source_import s USING(import_id) WHERE i.record_id=k.record_id AND s.complete=0)
    AND NOT EXISTS(SELECT 1 FROM knowledge_change_record x JOIN memory_change m ON m.sequence=x.change_sequence
      JOIN operation_attempt a ON a.attempt_id=m.cause_id JOIN operation o USING(operation_id) JOIN task t USING(task_id)
      WHERE x.revision_id=k.current_revision_id AND t.purpose='memory-review')
    AND NOT EXISTS(SELECT 1 FROM knowledge_change_record x JOIN memory_change m ON m.sequence=x.change_sequence
      JOIN operation o ON o.operation_id=m.cause_id JOIN task t USING(task_id)
      WHERE x.revision_id=k.current_revision_id AND t.purpose='memory-review')
    GROUP BY k.record_id ORDER BY v.last_queued_at IS NOT NULL,v.last_queued_at,k.record_id LIMIT ?`).all(limit) as {recordId:string;revisionId:string;sequence:number}[];
  for (const ref of candidates) {
    const record = knowledge.inspect(ref.recordId);
    if (!record?.current) continue;
    seeds.push({ ...ref, reason: 'revisit', text: JSON.stringify(record.content).slice(0, reviewScheduling.sourcePreviewCharacters) });
  }
  return seeds;
}
