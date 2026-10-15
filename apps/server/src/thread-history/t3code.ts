import type Database from 'better-sqlite3';
import { historyCursor, messageText, threadHistoryPolicy } from './types.ts';
import type { LocalThread, ThreadListPosition, ThreadMessagePage } from './types.ts';

const nativeIdSql = `coalesce(CASE WHEN s.provider_name='codex' THEN s.provider_thread_id END,
  CASE WHEN r.provider_name='codex' AND json_valid(r.resume_cursor_json) THEN json_extract(r.resume_cursor_json,'$.threadId') END)`;
export function t3Threads(db: Database.Database, since: string, limit: number, id?: string, nativeId?: string, after?: ThreadListPosition): LocalThread[] {
  return db.prepare(`SELECT t.thread_id AS id,t.title,p.workspace_root AS project,
    t.created_at AS createdAt,t.updated_at AS updatedAt,${nativeIdSql} AS nativeThreadId FROM projection_threads t
    JOIN projection_projects p ON p.project_id=t.project_id
    LEFT JOIN projection_thread_sessions s ON s.thread_id=t.thread_id
    LEFT JOIN provider_session_runtime r ON r.thread_id=t.thread_id
    WHERE t.deleted_at IS NULL AND p.deleted_at IS NULL AND t.updated_at>=?
    ${id === undefined ? '' : 'AND t.thread_id=?'}
    ${nativeId === undefined ? '' : `AND ${nativeIdSql}=?`}
    ${after ? 'AND (t.updated_at<? OR (t.updated_at=? AND t.thread_id>?))' : ''}
    ORDER BY t.updated_at DESC,t.thread_id ASC LIMIT ?`).all(since, ...(id === undefined ? [] : [id]), ...(nativeId === undefined ? [] : [nativeId]),
      ...(after ? [after.updatedAt, after.updatedAt, after.id] : []), limit)
    .map(row => {
      const { nativeThreadId, ...thread } = row as Omit<LocalThread, 'provider'> & { nativeThreadId: string | null };
      return { provider: 't3code', ...thread, ...(typeof nativeThreadId === 'string' ? { nativeThreadId } : {}) };
    });
}

export function t3Messages(db: Database.Database, threadId: string, after = 0, through = Number.MAX_SAFE_INTEGER): ThreadMessagePage {
  const rows = db.prepare(`SELECT rowid AS cursor,message_id AS id,role,
    substr(text,1,?) AS text,created_at AS occurredAt
    FROM projection_thread_messages WHERE thread_id=? AND rowid>? AND rowid<=? AND is_streaming=0
    AND role IN ('user','assistant') ORDER BY rowid LIMIT ?`)
    .iterate(threadHistoryPolicy.maximumMessageCharacters + 1, threadId, historyCursor(after), historyCursor(through), threadHistoryPolicy.messagesPerPage + 1) as
    Iterable<{ cursor: number; id: string; role: 'user' | 'assistant'; text: string; occurredAt: string }>;
  const messages: ThreadMessagePage['messages'] = [];
  let length = 0, cursor = after;
  for (const row of rows) {
    if (messages.length === threadHistoryPolicy.messagesPerPage) return { messages, nextCursor: cursor };
    const text = messageText(row.text);
    if (messages.length && length + text.length > threadHistoryPolicy.maximumPageCharacters) return { messages, nextCursor: cursor };
    messages.push({ id: row.id, role: row.role, text, occurredAt: row.occurredAt });
    length += text.length; cursor = row.cursor;
  }
  return { messages, nextCursor: null };
}
