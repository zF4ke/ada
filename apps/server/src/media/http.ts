import type { MediaProgress } from '../../../../packages/protocol/src/media.ts';

export const mediaPolicy = { uploadBytes: 20_000_000, imageResponseBytes: 40_000_000, audioResponseBytes: 20_000_000, transcriptResponseBytes: 1_000_000, maximumImages: 4, maximumImagePixels: 16_000_000, decodedImageBytes: 128_000_000 } as const;
export class MediaError extends Error {
  constructor(readonly code: string, message: string, readonly effectMayHaveOccurred = false, readonly status?: number) { super(message); }
}
export type Progress = (progress: MediaProgress) => void;
export function redactMediaSecret(value: string, key: string) {
  return [key, encodeURIComponent(key), Buffer.from(key).toString('base64')].filter(Boolean)
    .reduce((text, secret) => text.replaceAll(secret, '[redacted]'), value).slice(0, 1500);
}
export function mediaUsage(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const usage: Record<string, number> = {};
  for (const field of ['input_tokens', 'output_tokens', 'total_tokens', 'input_characters', 'output_characters', 'seconds']) {
    const count = (value as Record<string, unknown>)[field];
    if (typeof count === 'number' && Number.isFinite(count) && count >= 0) usage[field] = count;
  }
  return Object.keys(usage).length ? usage : null;
}
export async function mediaRequest(fetcher: typeof fetch, endpoint: string, key: string, path: string, body: string | FormData,
  maximum: number, signal: AbortSignal, progress: Progress, operation: string) {
  signal.throwIfAborted(); progress({ phase: 'submitting', operation });
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (typeof body === 'string') headers['Content-Type'] = 'application/json';
  let response: Response;
  try { response = await fetcher(`${endpoint}/${path}`, { method: 'POST', headers, body, signal, redirect: 'error' }); }
  catch { throw new MediaError(signal.aborted ? 'cancelled' : 'transport', signal.aborted ? 'Media request stopped. The provider may already have received it.' : 'The media provider did not return a response. Inspect the attempt before repeating it.', true); }
  let length = 0; const chunks: Uint8Array[] = [];
  try {
    if (!response.body) throw new MediaError('invalid_response', 'The media provider returned an empty body.', true);
    for await (const chunk of response.body) {
      signal.throwIfAborted(); length += chunk.length;
      if (length > maximum) throw new MediaError('response_too_large', 'The media response exceeded this operation\'s file budget.', true);
      chunks.push(chunk); progress({ phase: 'receiving', operation, bytes: length });
    }
  } catch (error) {
    if (error instanceof MediaError) throw error;
    throw new MediaError(signal.aborted ? 'cancelled' : 'transport', signal.aborted ? 'Media download stopped before publication.' : 'The media response was interrupted before publication.', true);
  }
  const bytes = Buffer.concat(chunks);
  if (!response.ok) {
    let detail = '';
    try { const value = JSON.parse(bytes.toString('utf8')); if (typeof value.error?.message === 'string') detail = value.error.message; } catch { /* A provider error need not contain JSON. */ }
    detail = redactMediaSecret(detail, key);
    const code = response.status === 401 || response.status === 403 ? 'authentication' : response.status === 429 ? 'rate_limit' : response.status === 402 ? 'quota' : 'provider';
    throw new MediaError(code, `Media provider HTTP ${response.status}${detail ? `: ${detail}` : '.'}`, true, response.status);
  }
  return { bytes, contentType: response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? '', requestId: response.headers.get('x-request-id') ? redactMediaSecret(response.headers.get('x-request-id')!, key) : null };
}
export function jsonResponse(bytes: Buffer, contentType: string): Record<string, unknown> {
  if (contentType !== 'application/json') throw new MediaError('invalid_response', 'The media provider returned an unexpected response type.', true);
  try { const value: unknown = JSON.parse(bytes.toString('utf8')); if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(); return value as Record<string, unknown>; }
  catch { throw new MediaError('invalid_response', 'The media provider returned invalid JSON.', true); }
}
