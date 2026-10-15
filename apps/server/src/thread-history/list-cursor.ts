import { ThreadHistoryError } from './types.ts';
import type { ThreadHistoryProvider, ThreadListPosition } from './types.ts';

type Cursor = { version: 1; provider: ThreadHistoryProvider; since: string } & ThreadListPosition;
const invalid = () => new ThreadHistoryError('This conversation-list cursor is invalid or belongs to a different list. Refresh the list to continue.');
const timestamp = (value: unknown): value is string => typeof value === 'string' && value.length <= 64 && Number.isFinite(Date.parse(value));

export function readThreadListCursor(value: string | undefined, provider: ThreadHistoryProvider, since?: string): Cursor | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(value)) throw invalid();
  let parsed: unknown;
  try {
    const bytes = Buffer.from(value, 'base64url');
    if (bytes.toString('base64url') !== value) throw invalid();
    parsed = JSON.parse(bytes.toString('utf8'));
  } catch { throw invalid(); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw invalid();
  const cursor = parsed as Record<string, unknown>;
  if (Object.keys(cursor).length !== 5 || cursor.version !== 1 || cursor.provider !== provider ||
      !timestamp(cursor.since) || !timestamp(cursor.updatedAt) || typeof cursor.id !== 'string' || !cursor.id || cursor.id.length > 4096 ||
      since !== undefined && (!timestamp(since) || new Date(since).toISOString() !== cursor.since)) throw invalid();
  return cursor as Cursor;
}

export function threadListCursor(provider: ThreadHistoryProvider, since: string, position: ThreadListPosition): string {
  return Buffer.from(JSON.stringify({ version: 1, provider, since, ...position })).toString('base64url');
}
