import { isIP } from 'node:net';

export type HostedRetrieval = {
  provider: 'jina-reader'; transportUrl: string; transportStatus: number; directStatus: 403;
  upstreamStatus: null; freshness: 'unverified'; format: 'hosted-markdown';
  qualification: string;
};

export function publicDocumentUrl(value: string): string | undefined {
  try {
    const url = new URL(value), host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search ||
      isIP(host.replace(/^\[|\]$/g, '')) || !host.includes('.') ||
      /(^|\.)(localhost|local|internal|home|lan|test|example|invalid|onion|arpa)$/.test(host)) return;
    url.hash = ''; return url.href;
  } catch { return; }
}

/** Only URLs returned by an admitted search in this task may leave Ada for hosted reading. */
export function indexedPublicDocuments(results: unknown[], requested: string[]): string[] {
  const wanted = new Set(requested.map(publicDocumentUrl).filter((url): url is string => Boolean(url))), found = new Set<string>();
  const inspect = (value: unknown) => {
    if (!value || typeof value !== 'object') return;
    const response = value as { provider?: unknown; results?: unknown[] };
    if (response.provider !== 'serper' || !Array.isArray(response.results)) return;
    for (const result of response.results) {
      if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string') continue;
      const url = publicDocumentUrl(result.url); if (url && wanted.has(url)) found.add(url);
    }
  };
  for (const value of results) {
    inspect(value);
    if (value && typeof value === 'object' && 'searches' in value && Array.isArray(value.searches)) {
      for (const search of value.searches) if (search && typeof search === 'object' && search.ok === true) inspect(search);
    }
  }
  return [...found];
}

export async function readHostedDocument(target: string, signal: AbortSignal, fetcher: typeof fetch, maximumBytes: number) {
  const normalized = publicDocumentUrl(target); if (!normalized) throw new Error('This URL is ineligible for hosted public reading.');
  const transportUrl = `https://r.jina.ai/${normalized}`;
  const response = await fetcher(transportUrl, { method: 'GET', redirect: 'error', credentials: 'omit', signal,
    headers: { Accept: 'application/json', 'X-Respond-With': 'markdown', 'X-Retain-Images': 'none', 'X-No-Cache': 'true', DNT: '1' } });
  if (!response.ok) { await response.body?.cancel(); throw new Error(`Hosted reader HTTP ${response.status}.`); }
  let bytes = 0; const chunks: Buffer[] = [];
  if (response.body) for await (const chunk of response.body) {
    signal.throwIfAborted(); bytes += chunk.length;
    if (bytes > maximumBytes) throw new Error('The hosted source exceeds the byte limit.');
    chunks.push(Buffer.from(chunk));
  }
  const original = Buffer.concat(chunks), body = JSON.parse(original.toString('utf8')) as { data?: { url?: unknown; title?: unknown; content?: unknown } };
  const data = body.data;
  if (!data || typeof data.url !== 'string' || publicDocumentUrl(data.url) !== normalized ||
    typeof data.content !== 'string' || !data.content.trim()) throw new Error('The hosted reader did not return the requested document.');
  const retrieval: HostedRetrieval = { provider: 'jina-reader', transportUrl, transportStatus: response.status, directStatus: 403,
    upstreamStatus: null, freshness: 'unverified', format: 'hosted-markdown',
    qualification: 'Hosted Markdown copy from Jina Reader after direct HTTP 403. The transport status and retained JSON bytes belong to the reader, not the publisher. Publisher status, completeness and freshness are unverified. Do not use this copy to verify live counts or exhaustive absence.' };
  return { original, text: data.content, title: typeof data.title === 'string' ? data.title : '', retrieval };
}
