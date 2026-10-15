import type Database from 'better-sqlite3';
import type { LocalThread, ThreadHistoryProvider, ThreadHistorySearch } from '../../../../packages/protocol/src/thread-history.ts';
import { codexMessageText } from './codex.ts';
import { messageText, threadHistoryPolicy } from './types.ts';

type SearchRow = { position: number; threadId: string; id: string; role: 'user' | 'assistant'; timestamp: string | number; text: string | null };
export function searchHistoryMessages(db: Database.Database, provider: ThreadHistoryProvider, query: string, since: string,
  before: number, thread: (id: string) => LocalThread) {
  const policy = threadHistoryPolicy;
  const sql = provider === 't3code'
    ? `SELECT rowid AS position,thread_id AS threadId,message_id AS id,role,created_at AS timestamp,
      CASE WHEN role IN ('user','assistant') AND is_streaming=0 THEN substr(text,1,?) END AS text
      FROM projection_thread_messages WHERE rowid<? ORDER BY rowid DESC LIMIT ?`
    : `SELECT rowid AS position,thread_id AS threadId,turn_id||'/'||item_id AS id,
      CASE WHEN item_type='userMessage' THEN 'user' ELSE 'assistant' END AS role,created_at_ms AS timestamp,
      CASE WHEN item_type IN ('userMessage','agentMessage') THEN substr(item_json,1,?) END AS text
      FROM thread_items WHERE rowid<? ORDER BY rowid DESC LIMIT ?`;
  const rows = db.prepare(sql).iterate((provider === 't3code' ? policy.maximumMessageCharacters : policy.maximumMessageJsonCharacters) + 1,
    before, policy.searchRowsPerPage) as Iterable<SearchRow>;
  const terms = query.split(/\s+/).map(term => new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'iu'));
  const matches: ThreadHistorySearch['matches'] = [];
  let scannedRows = 0, searchedMessages = 0, skippedMessages = 0, size = 0, position = before, stopped = false;
  for (const row of rows) {
    if (scannedRows && size + (row.text?.length ?? 0) > policy.searchPageCharacters) { stopped = true; break; }
    scannedRows++; position = row.position; size += row.text?.length ?? 0;
    if (!row.text) continue;
    const timestamp = typeof row.timestamp === 'number' ? row.timestamp : Date.parse(row.timestamp);
    if (!Number.isFinite(timestamp)) { skippedMessages++; continue; }
    const occurredAt = new Date(timestamp).toISOString();
    if (timestamp < Date.parse(since)) continue;
    let value: { role: 'user' | 'assistant'; text: string };
    try { value = provider === 'codex' ? codexMessageText(row.text) : { role: row.role, text: messageText(row.text) }; }
    catch { skippedMessages++; continue; }
    searchedMessages++;
    const found = terms.map(term => term.exec(value.text));
    if (found.some(match => !match)) continue;
    let metadata: LocalThread;
    try { metadata = thread(row.threadId); } catch { skippedMessages++; continue; }
    const offset = found[0]!.index, start = Math.max(0, offset - policy.searchExcerptCharacters / 4);
    const end = Math.min(value.text.length, start + policy.searchExcerptCharacters);
    matches.push({ thread: metadata, messageId: row.id, readCursor: Math.max(0, row.position - 1), role: value.role, occurredAt, excerpt: value.text.slice(start, end), start, end });
    if (matches.length === policy.searchMatchesPerPage) { stopped = true; break; }
  }
  const more = scannedRows === policy.searchRowsPerPage || stopped;
  return { matches, position, more, coverage: { scannedRows, searchedMessages, skippedMessages, complete: !more, since } };
}
