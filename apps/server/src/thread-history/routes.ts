import { CommandError } from '../../../../packages/protocol/src/index.ts';
import { ModelError } from '../models/json.ts';
import type { LocalThreadIngestion } from './ingestion.ts';
import { ThreadHistoryError } from './types.ts';
import type { ThreadHistoryProvider } from './types.ts';

const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
function provider(value: unknown): ThreadHistoryProvider {
  return value === 't3code' || value === 'codex' ? value : invalid('Choose T3 Code or Codex thread history.');
}
function identity(value: unknown): string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 ? value : invalid('Choose a local thread.');
}
function cursor(value: unknown): number {
  const number = typeof value === 'string' ? Number(value) : value ?? 0;
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= 0 ? number : invalid('Invalid thread history cursor.');
}
function allHistory(value: string | null) {
  return value === null ? undefined : value === 'true' ? true : value === 'false' ? false : invalid('Choose recent conversations or all history.');
}

/** Call inside the server's authenticated request handler and existing maintenance/write tracking. */
export async function threadHistoryRoute(history: LocalThreadIngestion, method: string | undefined, url: URL,
  read: () => Promise<unknown>): Promise<{ status: number; body: unknown } | null> {
  if (!['/v1/thread-history', '/v1/thread-history/search', '/v1/thread-history/preview', '/v1/thread-history/import'].includes(url.pathname)) return null;
  try { return await dispatch(history, method, url, read); }
  catch (error) {
    if (error instanceof ModelError) throw error;
    if (error instanceof CommandError || error instanceof ThreadHistoryError) throw new ModelError('invalid_request', error.message);
    throw new ModelError('source_unavailable', 'Local thread history could not be read or imported. The apps must have saved their history on the Ada server PC. Existing imported messages remain saved; refresh and retry the same page.');
  }
}

async function dispatch(history: LocalThreadIngestion, method: string | undefined, url: URL, read: () => Promise<unknown>) {
  if (method === 'GET' && url.pathname === '/v1/thread-history') {
    const since = url.searchParams.get('since') ?? undefined, limit = url.searchParams.get('limit'), cursor = url.searchParams.get('cursor') ?? undefined;
    return { status: 200, body: history.preview(provider(url.searchParams.get('provider')), { since, cursor, allHistory: allHistory(url.searchParams.get('allHistory')), ...(limit === null ? {} : { limit: Number(limit) }) }) };
  }
  if (method === 'GET' && url.pathname === '/v1/thread-history/search') {
    return { status: 200, body: history.search(provider(url.searchParams.get('provider')), url.searchParams.get('query') ?? '', {
      since: url.searchParams.get('since') ?? undefined, allHistory: allHistory(url.searchParams.get('allHistory')), cursor: url.searchParams.get('cursor') ?? undefined,
    }) };
  }
  if (method === 'GET' && url.pathname === '/v1/thread-history/preview') {
    return { status: 200, body: history.page(provider(url.searchParams.get('provider')), identity(url.searchParams.get('id')), cursor(url.searchParams.get('cursor'))) };
  }
  if (method === 'POST' && url.pathname === '/v1/thread-history/import') {
    const input = await read();
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['provider', 'id', 'cursor'].includes(key))) invalid('Invalid local thread import.');
    const value = input as { provider?: unknown; id?: unknown; cursor?: unknown };
    return { status: 200, body: await history.importPage(provider(value.provider), identity(value.id), cursor(value.cursor)) };
  }
  return { status: 405, body: { error: 'Method not allowed.' } };
}
