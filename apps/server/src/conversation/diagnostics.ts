import type Database from 'better-sqlite3';
import { CommandError } from '../../../../packages/protocol/src/index.ts';

type Failure = { cursor: number; commandId: string; attemptId: string; recordedAt: string; error: string; model: string; tools: string | null };
const diagnosticPolicy = { pageSize: 10 } as const;
/** Inspect failure receipts without loading images, source bodies, credentials or full model transcripts. */
export function conversationDiagnostics(db: Database.Database, commandId?: string, before = Number.MAX_SAFE_INTEGER) {
  if (commandId !== undefined && (typeof commandId !== 'string' || commandId.length > 128) || !Number.isSafeInteger(before) || before < 1) {
    throw new CommandError('invalid_input', 'Use a command identity and the returned diagnostic cursor.');
  }
  const rows = db.prepare(`SELECT a.rowid AS cursor,a.command_id AS commandId,a.attempt_id AS attemptId,
    a.created_at AS recordedAt,a.error,json_extract(a.request,'$.model') AS model,json_extract(m.value,'$.tools') AS tools
    FROM interpretation_attempt a JOIN input_handling h USING(command_id)
    JOIN input_command c USING(command_id) JOIN knowledge_revision r ON r.revision_id=c.source_revision_id
    JOIN payload p ON p.payload_id=r.content_payload_id LEFT JOIN model_attempt m USING(attempt_id)
    WHERE a.status='failed' AND a.rowid<? AND (? IS NULL OR a.command_id=?)
    AND p.deleted_at IS NULL AND coalesce(json_extract(h.value,'$.deleted'),0)=0
    ORDER BY a.rowid DESC LIMIT ?`).all(before, commandId ?? null, commandId ?? null, diagnosticPolicy.pageSize + 1) as Failure[];
  return { items: rows.slice(0, diagnosticPolicy.pageSize).map(row => ({ ...row, tools: row.tools ? JSON.parse(row.tools) as unknown : [],
    detailRetained: row.error !== 'invalid_input',
    qualification: row.error === 'invalid_input' ? 'This older failure retained only its error code. Proposed calls identify what was attempted, but do not establish the rejection reason.' : 'The error is a retained failure receipt. Proposed calls are not proof of successful execution.' })),
    nextCursor: rows.length > diagnosticPolicy.pageSize ? rows[diagnosticPolicy.pageSize - 1]!.cursor : null };
}

export const conversationFailureTool: import('../models/request.ts').ToolSchema = { type: 'function', function: { name: 'inspect_conversation_failure', description: 'Inspect recent failed conversation requests, precise retained errors, model route and proposed tool calls. Use this to diagnose Ada failures directly in chat. Filter by commandId or page with nextCursor. Older code-only failures explicitly identify missing detail. Reading does not retry a request or start work.', parameters: {
    type: 'object', additionalProperties: false, properties: { commandId: { type: 'string', minLength: 1, maxLength: 128 }, before: { type: 'integer', minimum: 1 } },
  } } };
