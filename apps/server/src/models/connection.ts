import { ModelError } from './json.ts';

export const modelConnectionPolicy = { responseHeadersTimeoutMs: 120_000 } as const;

/** Limit silence before response headers without timing out a stream that is making progress. */
export async function modelResponse(transport: typeof fetch, url: string, init: RequestInit, signal: AbortSignal,
  timeoutMs: number = modelConnectionPolicy.responseHeadersTimeoutMs): Promise<Response> {
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), timeoutMs);
  try { return await transport(url, { ...init, signal: AbortSignal.any([signal, waiting.signal]) }); }
  catch (error) {
    if (signal.aborted) throw error;
    if (waiting.signal.aborted) throw new ModelError('connection_timeout', 'The provider did not start its response. Your request is retained.', true);
    throw error;
  } finally { clearTimeout(timer); }
}
