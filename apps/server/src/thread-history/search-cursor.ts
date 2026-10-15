import type { ThreadHistoryProvider } from './types.ts';
import { ThreadHistoryError } from './types.ts';

type SearchCursor = { version: 1; provider: ThreadHistoryProvider; query: string; since: string; before: number };
const invalid = () => new ThreadHistoryError('This search cursor is invalid or belongs to a different search. Start the search again.');
export function readSearchCursor(token: string | undefined, provider: ThreadHistoryProvider, query: string, since?: string): SearchCursor | undefined {
  if (token === undefined) return undefined;
  if (typeof token !== 'string' || token.length > 8192 || !/^[A-Za-z0-9_-]+$/.test(token)) throw invalid();
  let value: unknown;
  try {
    const bytes = Buffer.from(token, 'base64url');
    if (bytes.toString('base64url') !== token) throw invalid();
    value = JSON.parse(bytes.toString('utf8'));
  } catch { throw invalid(); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const cursor = value as Record<string, unknown>;
  if (Object.keys(cursor).length !== 5 || cursor.version !== 1 || cursor.provider !== provider || cursor.query !== query ||
      typeof cursor.since !== 'string' || !Number.isFinite(Date.parse(cursor.since)) ||
      !Number.isSafeInteger(cursor.before) || Number(cursor.before) < 1 ||
      since !== undefined && new Date(since).toISOString() !== cursor.since) throw invalid();
  return cursor as SearchCursor;
}
export function searchCursor(provider: ThreadHistoryProvider, query: string, since: string, before: number) {
  return Buffer.from(JSON.stringify({ version: 1, provider, query, since, before })).toString('base64url');
}
