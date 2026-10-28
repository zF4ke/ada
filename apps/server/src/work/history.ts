import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { WorkAttempt } from '../../../../packages/protocol/src/work.ts';
import type { ToolSchema } from '../models/request.ts';
import { inheritedHistoryScope } from './follow-up.ts';
import type { ModelAttempt, NativePublicWebGrant } from '../../../../packages/protocol/src/models.ts';
import { isDeepStrictEqual } from 'node:util';

export type HistoryQuery = { taskId?: string; after?: number; operationId?: string; offset?: number; hash?: string };
type HistoryOperation = { cursor: number; operationId: string; adapter: string; attemptId: string; outcome: string; sentAt: string | null; endedAt: string | null; released: boolean };
export type HistoryPage = { kind: 'index'; operations: HistoryOperation[]; nextCursor: number | null } |
  { kind: 'evidence'; operationId: string; attemptId: string; hash: string; offset: number; content: string; nextOffset: number | null };
export const historyTool: ToolSchema = { type: 'function', function: { name: 'read_task_history',
  description: 'Read durable execution evidence for this task or an inherited source task, including results no longer in working context. With no operationId, lists eight operations after a returned cursor. With operationId, reads a bounded JSON evidence slice. Continue with the returned offset and hash. Other tasks and deleted content are unavailable. Call alone.',
  parameters: { type: 'object', additionalProperties: false, properties: {
    taskId:{type:'string',pattern:'^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$',description:'Optional source task from explicitly inherited follow-up context. Other task histories are unavailable.'},
    after: { type: 'integer', minimum: 0 }, operationId: { type: 'string', pattern: '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' },
    offset: { type: 'integer', minimum: 0 }, hash: { type: 'string', pattern: '^[a-f0-9]{64}$' },
  } },
} };

export function readTaskHistory(db: Database.Database, taskId: string, query: HistoryQuery, attempt: (id: string) => WorkAttempt | undefined): HistoryPage {
  if (!query || Object.keys(query).some(key => !['taskId','after', 'operationId', 'offset', 'hash'].includes(key)) ||
    !Number.isSafeInteger(query.after ?? 0) || (query.after ?? 0) < 0 || !Number.isSafeInteger(query.offset ?? 0) || (query.offset ?? 0) < 0) throw new CommandError('invalid_input', 'Invalid history cursor.');
  if (db.prepare('SELECT 1 FROM erased_task WHERE task_id=?').get(taskId)) throw new CommandError('conflict', 'This task used deleted context.');
  let maximumAttemptRowid: number | null = null;
  if(query.taskId!==undefined&&query.taskId!==taskId){
    const scope=typeof query.taskId==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(query.taskId)?inheritedHistoryScope(db,taskId,query.taskId):undefined;
    if(!scope)throw new CommandError('invalid_input','Only this task and its inherited source histories are available.');
    maximumAttemptRowid=scope.maximumAttemptRowid;
    if(db.prepare('SELECT 1 FROM erased_task WHERE task_id=?').get(query.taskId))throw new CommandError('conflict','Inherited context was deleted.');
    taskId=query.taskId;
  }
  if (!query.operationId) {
    if (query.offset || query.hash) throw new CommandError('invalid_input', 'Choose an operation before reading its content.');
    const rows = db.prepare(`SELECT o.rowid AS cursor,o.operation_id AS operationId,o.adapter,a.attempt_id AS attemptId,a.outcome,a.sent_at AS sentAt,a.ended_at AS endedAt,a.released
      FROM operation o JOIN operation_attempt a USING(operation_id) WHERE o.task_id=? AND o.rowid>?
      AND (? IS NULL OR a.rowid<=?)
      AND a.attempt_number=(SELECT max(a2.attempt_number) FROM operation_attempt a2 WHERE a2.operation_id=o.operation_id AND (? IS NULL OR a2.rowid<=?))
      ORDER BY o.rowid LIMIT 9`).all(taskId, query.after ?? 0, maximumAttemptRowid, maximumAttemptRowid, maximumAttemptRowid, maximumAttemptRowid) as { cursor: number; operationId: string; adapter: string; attemptId: string; outcome: string; sentAt: string | null; endedAt: string | null; released: number }[];
    return { kind: 'index', operations: rows.slice(0, 8).map(row => ({ ...row, released: Boolean(row.released) })), nextCursor: rows.length > 8 ? rows[7]!.cursor : null };
  }
  if (query.after || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(query.operationId)) throw new CommandError('invalid_input', 'Invalid operation identity.');
  const row = db.prepare(`SELECT a.attempt_id AS id FROM operation o JOIN operation_attempt a USING(operation_id)
    WHERE o.task_id=? AND o.operation_id=? AND (? IS NULL OR a.rowid<=?) ORDER BY a.attempt_number DESC LIMIT 1`).get(taskId, query.operationId, maximumAttemptRowid, maximumAttemptRowid) as { id: string } | undefined;
  if (!row) throw new CommandError('invalid_input', 'That operation is not part of this task.');
  const observed = attempt(row.id)!;
  const { request, result, ...identity } = observed;
  // Native reasoning and recursively embedded prompts are not portable evidence.
  const model = result as ModelAttempt | null;
  const grant = (request as { nativePublicWeb?: NativePublicWebGrant } | null)?.nativePublicWeb, native = model?.nativePublicWeb;
  const nativeEvidence = observed.adapter === 'model' && grant && native && native.derived === true && native.originalBodies === false &&
    grant.operationId === observed.operationId && grant.taskId === observed.taskId && isDeepStrictEqual(grant, native.grant) ? native : undefined;
  const content = JSON.stringify(observed.adapter === 'model' ? { ...identity, result: model ? { text: model.text, status: model.status, tools: model.tools, usage: model.usage,
    ...(nativeEvidence ? { nativePublicWeb: nativeEvidence } : {}) } : null } : { ...identity, request, result });
  const hash = createHash('sha256').update(content).digest('hex'), offset = query.offset ?? 0;
  if (offset > content.length || offset && query.hash !== hash || query.hash !== undefined && query.hash !== hash) throw new CommandError('conflict', 'The observation changed. Read it again from the start.');
  if (offset && /[\uDC00-\uDFFF]/.test(content[offset]!)) throw new CommandError('invalid_input', 'Use the returned history offset.');
  let end = Math.min(content.length, offset + 8000);
  if (end < content.length && /[\uD800-\uDBFF]/.test(content[end - 1]!)) end--;
  return { kind: 'evidence', operationId: observed.operationId, attemptId: observed.id, hash, offset, content: content.slice(offset, end), nextOffset: end < content.length ? end : null };
}
