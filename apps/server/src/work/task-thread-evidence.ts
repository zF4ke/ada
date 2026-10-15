import type Database from 'better-sqlite3';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { TaskThreadEvidence, TaskThreadEvidenceQuery } from '../../../../packages/protocol/src/task-thread.ts';
import { redactTaskText } from './task-thread.ts';

export const threadEvidencePolicy = { fields: 16, characters: 8000, redactionOverlap: 4096 } as const;
/** Page scalar tool fields instead of transferring a giant attempt or embedded model prompts. */
export function readThreadEvidence(db: Database.Database, taskId: string, attemptId: string, query: TaskThreadEvidenceQuery = {}): TaskThreadEvidence {
  if (!query || Object.keys(query).some(key => !['after', 'field', 'offset', 'call'].includes(key)) || query.offset !== undefined && query.field === undefined || query.field !== undefined && query.after !== undefined)
    throw new CommandError('invalid_input', 'Invalid evidence cursor.');
  for (const value of Object.values(query)) if (!Number.isSafeInteger(value) || value! < 0) throw new CommandError('invalid_input', 'Invalid evidence cursor.');
  if (db.prepare('SELECT 1 FROM erased_task WHERE task_id=?').get(taskId)) throw new CommandError('conflict', 'This task used deleted context.');
  const operation = db.prepare('SELECT o.adapter FROM operation o JOIN operation_attempt a USING(operation_id) WHERE o.task_id=? AND a.attempt_id=?').get(taskId, attemptId) as { adapter: string } | undefined;
  if (!operation) throw new CommandError('invalid_input', 'Choose an attempt from this task.');
  if (query.call !== undefined && operation.adapter !== 'model') throw new CommandError('invalid_input', 'Choose a model tool call.');
  const offset = query.offset ?? 0;
  const rows = db.prepare(`SELECT j.id AS cursor,j.fullkey AS path,
      substr(CAST(j.atom AS TEXT),?+1,?) AS text,length(CAST(j.atom AS TEXT)) AS characters
    FROM operation o JOIN operation_attempt a USING(operation_id) LEFT JOIN model_attempt m ON m.attempt_id=a.attempt_id,
      json_tree(CASE WHEN o.adapter='model' THEN json_object('answer',coalesce(json_extract(m.value,'$.text'),json_extract(a.result,'$.text')),
        'thinking',coalesce(json_extract(m.value,'$.thinking.text'),json_extract(a.result,'$.thinking.text')),
        'toolCalls',json(coalesce(json_extract(m.value,'$.tools'),json_extract(a.result,'$.tools'),'[]')))
        ELSE json_object('arguments',json(o.request),'result',json(a.result)) END) j
    WHERE o.task_id=? AND a.attempt_id=?
      AND j.atom IS NOT NULL AND (? IS NULL OR j.id=?) AND j.id>?
      AND (? IS NULL OR j.fullkey LIKE ?)
      AND lower(j.fullkey) NOT LIKE '%token%' AND lower(j.fullkey) NOT LIKE '%password%'
      AND lower(j.fullkey) NOT LIKE '%secret%' AND lower(j.fullkey) NOT LIKE '%api_key%'
      AND lower(j.fullkey) NOT LIKE '%apikey%' AND lower(j.fullkey) NOT LIKE '%authorization%'
      AND lower(j.fullkey) NOT LIKE '%credential%'
    ORDER BY j.id LIMIT ?`).all(0, offset + threadEvidencePolicy.characters + threadEvidencePolicy.redactionOverlap, taskId, attemptId,
      query.field ?? null, query.field ?? null, query.field !== undefined ? 0 : query.after ?? 0,
      query.call ?? null, `$.toolCalls[${query.call}].%`, threadEvidencePolicy.fields + 1) as { cursor: number; path: string; text: string; characters: number }[];
  const fields = rows.slice(0, threadEvidencePolicy.fields).map(row => ({ cursor: row.cursor, path: row.path,
    text: [...redactTaskText(row.text, true)!].slice(offset, offset + threadEvidencePolicy.characters).join(''),
    nextOffset: row.characters > offset + threadEvidencePolicy.characters ? offset + threadEvidencePolicy.characters : null }));
  return { fields, nextCursor: rows.length > threadEvidencePolicy.fields ? fields.at(-1)!.cursor : null };
}
