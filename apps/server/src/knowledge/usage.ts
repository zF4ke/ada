import type Database from 'better-sqlite3';
import type { KnowledgeUsage } from '../../../../packages/protocol/src/knowledge.ts';
import type { MemoryReviewActivity } from '../../../../packages/protocol/src/memory-reviews.ts';

/** Selection is an observed context decision, not proof of a better answer. */
export function knowledgeUsage(db: Database.Database, recordId: string): KnowledgeUsage {
  const selected = `FROM knowledge_revision r JOIN activation_selection s ON s.revision_id=r.revision_id
    JOIN knowledge_activation a USING(activation_id) JOIN task t ON t.task_id=a.task_id
    WHERE r.record_id=? AND NOT EXISTS(SELECT 1 FROM erased_task e WHERE e.task_id=t.task_id)`;
  const counts = db.prepare(`SELECT count(DISTINCT CASE WHEN t.purpose='owner' THEN t.task_id END) AS ownerTasks,
    count(DISTINCT CASE WHEN t.purpose='memory-review' THEN t.task_id END) AS reviewTasks ${selected}`).get(recordId) as Pick<KnowledgeUsage,'ownerTasks'|'reviewTasks'>;
  const recent = db.prepare(`SELECT taskId,goal,status,revisionId,purpose,selectedAt FROM (
    SELECT t.task_id AS taskId,t.goal,t.status,s.revision_id AS revisionId,s.purpose,a.created_at AS selectedAt,
    row_number() OVER(PARTITION BY t.task_id ORDER BY a.rowid DESC) AS latest ${selected} AND t.purpose='owner'
    ) WHERE latest=1 ORDER BY selectedAt DESC,taskId DESC LIMIT 5`).all(recordId) as KnowledgeUsage['recent'];
  return {...counts,recent};
}

export function memoryReviewActivity(db: Database.Database): MemoryReviewActivity {
  const kinds = ['relationship','group'] as const;
  const stored = db.prepare(`SELECT k.kind,count(*) AS records FROM knowledge_record k WHERE k.deleted_at IS NULL AND k.kind IN ('relationship','group') GROUP BY k.kind`).all() as {kind:string;records:number}[];
  const selections = db.prepare(`SELECT k.kind,count(DISTINCT CASE WHEN t.purpose='owner' THEN t.task_id END) AS ownerTasks,
    count(DISTINCT CASE WHEN t.purpose='memory-review' THEN t.task_id END) AS reviewTasks
    FROM knowledge_record k CROSS JOIN knowledge_revision r ON r.record_id=k.record_id CROSS JOIN activation_selection s ON s.revision_id=r.revision_id JOIN knowledge_activation a USING(activation_id) JOIN task t ON t.task_id=a.task_id
    WHERE k.deleted_at IS NULL AND k.kind IN ('relationship','group') AND NOT EXISTS(SELECT 1 FROM erased_task e WHERE e.task_id=t.task_id) GROUP BY k.kind`).all() as {kind:string;ownerTasks:number;reviewTasks:number}[];
  // Read statuses from the covering index without visiting large task continuation rows.
  const reviews = db.prepare(`WITH review_rows AS MATERIALIZED(SELECT t.rowid AS id FROM memory_review_job j CROSS JOIN task t ON t.task_id=j.task_id
    WHERE NOT EXISTS(SELECT 1 FROM erased_task e WHERE e.task_id=j.task_id))
    SELECT count(CASE WHEN status='completed' THEN 1 END) AS completedReviews,count(CASE WHEN status='failed' THEN 1 END) AS failedReviews
    FROM task INDEXED BY task_eligible WHERE rowid IN(SELECT id FROM review_rows)`).get() as Pick<MemoryReviewActivity,'completedReviews'|'failedReviews'>;
  const {insights} = db.prepare('SELECT count(*) AS insights FROM memory_insight').get() as {insights:number};
  return {...reviews,insights,kinds:kinds.map(kind=>({kind,records:stored.find(row=>row.kind===kind)?.records??0,
    ownerTasks:selections.find(row=>row.kind===kind)?.ownerTasks??0,reviewTasks:selections.find(row=>row.kind===kind)?.reviewTasks??0}))};
}
