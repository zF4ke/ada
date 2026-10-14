import type Database from 'better-sqlite3';
import { selectedTaskGuidance, type GuidanceObservation } from './task-guidance.ts';

/** Read only successful installed-skill observations. Continuations and shell text cannot create guidance. */
export function readTaskGuidance(db: Database.Database, taskId: string) {
  if (db.prepare('SELECT 1 FROM erased_task WHERE task_id=?').get(taskId)) return { files: [] };
  const rows = db.prepare(`WITH selected AS (
    SELECT o.rowid AS cursor,o.adapter,o.operation_id AS operationId,o.request,a.result,
      row_number() OVER (PARTITION BY o.adapter,json_extract(o.request,'$.project'),
        CASE WHEN o.adapter='read_skill' THEN json_extract(a.result,'$.id') END,
        CASE WHEN o.adapter='read_skill' THEN json_extract(a.result,'$.path') END,
        CASE WHEN o.adapter='read_skill' THEN json_extract(a.result,'$.offset') END,
        CASE WHEN o.adapter='read_skill' THEN json_extract(a.result,'$.fileVersion') END,
        CASE WHEN o.adapter='read_skill' THEN json_extract(a.result,'$.hash') END
        ORDER BY o.rowid DESC) AS duplicate
    FROM operation o JOIN operation_attempt a USING(operation_id)
    WHERE o.task_id=? AND o.adapter IN ('read_skill','list_skills') AND a.outcome='succeeded'
    AND a.attempt_number=(SELECT max(attempt_number) FROM operation_attempt WHERE operation_id=o.operation_id))
    SELECT adapter,operationId,request,result FROM selected WHERE duplicate=1 ORDER BY cursor`).all(taskId) as { adapter: string; operationId: string; request: string; result: string }[];
  const observations: GuidanceObservation[] = rows.map(row => ({ ...row, request: JSON.parse(row.request), result: JSON.parse(row.result) }));
  return selectedTaskGuidance(observations);
}
