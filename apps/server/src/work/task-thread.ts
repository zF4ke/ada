import type Database from 'better-sqlite3';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { TaskThreadItem, TaskThreadPage } from '../../../../packages/protocol/src/task-thread.ts';

export const taskThreadPolicy = { pageSize: 30, textCharacters: 12000, proposalNames: 16, proposalNameCharacters: 100 } as const;
export function redactTaskText(text: string | null, preserveLength = false) {
  const replacement = (match: string, prefix: string) => prefix + (preserveLength ? '*'.repeat([...match].length - [...prefix].length) : '[redacted]');
  return text?.replace(/\b(Bearer\s+)[\w.+\/-]+/gi, replacement)
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password)["']?\s*[=:]\s*["']?)[^\s"',;}]+/gi, replacement) ?? null;
}

/** Read only display fields. Never retrieve model prompts, native reasoning or credentials. */
export function readTaskThread(db: Database.Database, taskId: string, before?: number, watch?: string[]): TaskThreadPage {
  if (before !== undefined && (!Number.isSafeInteger(before) || before < 1)) throw new CommandError('invalid_input', 'Invalid task thread cursor.');
  if (watch !== undefined && (!Array.isArray(watch) || watch.length > taskThreadPolicy.pageSize || watch.some(id => typeof id !== 'string' || id.length > 200))) throw new CommandError('invalid_input', 'Invalid watched task attempts.');
  if (db.prepare('SELECT 1 FROM erased_task WHERE task_id=?').get(taskId)) throw new CommandError('conflict', 'This task used deleted context.');
  const rows = db.prepare(`SELECT a.rowid AS cursor,a.attempt_id AS id,a.admitted_at AS at,a.ended_at AS endedAt,o.adapter AS name,a.outcome,a.retry_at AS retryAt,
    CASE WHEN o.adapter='report_task_progress' THEN substr(json_extract(o.request,'$.text'),1,?)
      WHEN o.adapter='model' THEN substr(coalesce(json_extract(m.value,'$.text'),json_extract(a.result,'$.text')),1,?) ELSE null END AS text,
    CASE WHEN o.adapter='model' THEN substr(coalesce(json_extract(m.value,'$.thinking.text'),json_extract(a.result,'$.thinking.text')),1,?) ELSE null END AS thinking,
    CASE WHEN o.adapter='model' THEN (SELECT json_group_array(name) FROM (SELECT substr(json_extract(value,'$.name'),1,?) AS name
      FROM json_each(coalesce(json_extract(m.value,'$.tools'),json_extract(a.result,'$.tools'),'[]'))
      WHERE json_type(value,'$.name')='text' LIMIT ?)) ELSE '[]' END AS proposals
    FROM operation o JOIN operation_attempt a USING(operation_id) LEFT JOIN model_attempt m ON m.attempt_id=a.attempt_id AND o.adapter='model'
    WHERE o.task_id=? AND (? IS NULL OR a.rowid<?)
      AND (? IS NULL OR a.attempt_id IN (SELECT value FROM json_each(?)))
    ORDER BY a.rowid DESC LIMIT ?`).all(taskThreadPolicy.textCharacters + 1, taskThreadPolicy.textCharacters + 1,
      taskThreadPolicy.textCharacters + 1, taskThreadPolicy.proposalNameCharacters, taskThreadPolicy.proposalNames, taskId, before ?? null, before ?? null, watch ? JSON.stringify(watch) : null, watch ? JSON.stringify(watch) : null,
      taskThreadPolicy.pageSize + 1) as (Omit<TaskThreadItem, 'truncated' | 'proposals'> & { proposals: string })[];
  const items = rows.slice(0, taskThreadPolicy.pageSize).map(row => ({ ...row,
    text: redactTaskText(row.text?.slice(0, taskThreadPolicy.textCharacters) ?? null),
    thinking: redactTaskText(row.thinking?.slice(0, taskThreadPolicy.textCharacters) ?? null),
    proposals: JSON.parse(row.proposals) as string[],
    truncated: (row.text?.length ?? 0) > taskThreadPolicy.textCharacters || (row.thinking?.length ?? 0) > taskThreadPolicy.textCharacters,
  })).reverse();
  return { items, olderCursor: rows.length > taskThreadPolicy.pageSize ? items[0]!.cursor : null };
}
