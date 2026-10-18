import type Database from 'better-sqlite3';
import { ThreadHistoryError, historyCursor, messageText, threadHistoryPolicy } from './types.ts';
import type { LocalThread, ThreadListPosition, ThreadMessagePage } from './types.ts';

export function codexThreads(db: Database.Database, since: string, limit: number, id?: string, after?: ThreadListPosition): LocalThread[] {
  const afterSeconds = after ? Math.floor(Date.parse(after.updatedAt) / 1000) : 0;
  // Older Codex databases lack originator. A project path or title cannot establish ownership.
  const hasOriginator = (db.prepare('PRAGMA table_info(threads)').all() as { name: string }[]).some(column => column.name === 'originator');
  const rows = db.prepare(`SELECT id,title,cwd AS project,created_at,updated_at,archived
    FROM threads WHERE updated_at>=? ${id === undefined ? '' : 'AND id=?'}
    ${hasOriginator ? "AND (originator IS NULL OR originator COLLATE NOCASE <> 'ada')" : ''}
    ${after ? 'AND (updated_at<? OR (updated_at=? AND id>?))' : ''} ORDER BY updated_at DESC,id ASC LIMIT ?`)
    .all(Math.floor(Date.parse(since) / 1000), ...(id === undefined ? [] : [id]),
      ...(after ? [afterSeconds, afterSeconds, after.id] : []), limit) as
    { id: string; title: string; project: string; created_at: number; updated_at: number; archived: number }[];
  return rows.map(({ created_at, updated_at, archived, ...row }) => ({ provider: 'codex', ...row, ...(archived ? { archived: true } : {}),
    createdAt: new Date(created_at * 1000).toISOString(), updatedAt: new Date(updated_at * 1000).toISOString() }));
}

export function codexMessageText(raw: string): { role: 'user' | 'assistant'; text: string } {
  if (raw.length > threadHistoryPolicy.maximumMessageJsonCharacters) {
    throw new ThreadHistoryError('This Codex message exceeds the thread import page limit. Its text was not truncated.');
  }
  const item = JSON.parse(raw) as { type: string; text?: string; content?: { type: string; text?: string }[] };
  if (item.type === 'agentMessage') return { role: 'assistant', text: messageText(item.text) };
  if (item.type !== 'userMessage' || !Array.isArray(item.content)) throw new ThreadHistoryError('Unsupported Codex history item.');
  // Images remain in Codex. Import their presence, never a base64 image or a local attachment path.
  const text = item.content.map(part => part.type === 'text' ? messageText(part.text) : `[Attachment: ${part.type}]`).join('\n');
  return { role: 'user', text: messageText(text) };
}

export function codexMessages(db: Database.Database, threadId: string, after = 0, through = Number.MAX_SAFE_INTEGER): ThreadMessagePage {
  const rows = db.prepare(`SELECT rowid AS cursor,item_id AS id,turn_id AS turnId,created_at_ms AS timestamp,
    substr(item_json,1,?) AS json FROM thread_items WHERE thread_id=? AND rowid>? AND rowid<=?
    AND item_type IN ('userMessage','agentMessage') ORDER BY rowid LIMIT ?`)
    .iterate(threadHistoryPolicy.maximumMessageJsonCharacters + 1, threadId, historyCursor(after), historyCursor(through), threadHistoryPolicy.messagesPerPage + 1) as
    Iterable<{ cursor: number; id: string; turnId: string; timestamp: number; json: string }>;
  const messages: ThreadMessagePage['messages'] = [];
  let length = 0, cursor = after;
  for (const row of rows) {
    if (messages.length === threadHistoryPolicy.messagesPerPage) return { messages, nextCursor: cursor };
    const item = codexMessageText(row.json);
    if (messages.length && length + item.text.length > threadHistoryPolicy.maximumPageCharacters) return { messages, nextCursor: cursor };
    messages.push({ id: `${row.turnId}/${row.id}`, occurredAt: new Date(row.timestamp).toISOString(), ...item });
    length += item.text.length; cursor = row.cursor;
  }
  return { messages, nextCursor: null };
}
