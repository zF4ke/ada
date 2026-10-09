import type Database from 'better-sqlite3';

/** Successful discovery receipts are the durable exposure state, independent of projected task history. */
export function discoveredToolNames(db: Database.Database, taskId: string): string[] {
  return (db.prepare(`SELECT DISTINCT exposed.value AS name FROM operation o JOIN operation_attempt a USING(operation_id)
    JOIN json_each(a.result,'$.loaded') exposed
    WHERE o.task_id=? AND o.adapter='discover_tools' AND a.outcome='succeeded' AND a.released=1
      AND a.sent_at IS NOT NULL AND exposed.type='text' ORDER BY exposed.value`).all(taskId) as { name: string }[]).map(row => row.name);
}
