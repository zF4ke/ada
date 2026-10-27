import { ModelCredentials } from '../models/credentials.ts';
import type { WebSearchResponse, WebSearchState } from '../../../../packages/protocol/src/web-search.ts';

export class SearchError extends Error {
  constructor(readonly code: 'not_configured' | 'authentication' | 'quota' | 'rate_limit' | 'transport' | 'invalid_response' | 'cancelled', message: string) { super(message); }
}

const indexedEvidence = () => ({ evidence: 'indexed excerpts' as const,
  sourceStatus: { origin: 'provider-index' as const, directlyRead: false as const, complete: false as const,
    freshness: 'unverified' as const, authority: 'unclassified' as const, coverage: 'not-exhaustive' as const },
  guidance: 'Provider-indexed snippets are partial and may be stale. Their timestamps record search retrieval, not page observation. Verify originals for essential current or disputed facts. After direct access fails, a clear excerpt from an identified primary source may support a narrow, uncontested claim that does not depend on current state. Attribute it as indexed and disclose the access limit; another attempt at the same unavailable page needs new evidence. Snippets do not verify live counts, complete coverage or absence.' });

/** Only the configured provider receives queries; excerpts retain their indexed provenance. */
export class WebSearch {
  private readonly credentials: ModelCredentials;
  constructor(directory: string, private readonly fetcher = fetch, credential = new ModelCredentials(directory, process.env.SERPER_API_KEY, 'serper')) { this.credentials = credential; }
  async state(): Promise<WebSearchState> {
    const key = this.credentials;
    try { await key.load(); return { provider: 'serper', configured: key.configured() }; }
    catch { return { provider: 'serper', configured: false, error: 'The saved search key could not be opened. Reconnect Serper.' }; }
  }
  async connect(input: unknown) {
    if (!input || typeof input !== 'object' || !('key' in input)) throw new SearchError('authentication', 'Enter a Serper API key.');
    await this.credentials.set(input.key); return this.state();
  }
  async batch(queries: string[], count: number, signal: AbortSignal) {
    if (!Array.isArray(queries) || !queries.length || queries.length > 4 || queries.some(query => typeof query !== 'string' || !query.trim() || query.length > 1000)) throw new SearchError('invalid_response', 'Use between one and four queries, each up to 1000 characters.');
    const searches = await Promise.all(queries.map(async (query, index) => {
      try {
        const { guidance: _guidance, ...observed } = await this.search(query, count, signal);
        return { index, ok: true as const, ...observed };
      }
      catch (error) {
        if (signal.aborted || error instanceof SearchError && error.code === 'cancelled') throw new SearchError('cancelled', 'Search stopped.');
        const code = error instanceof SearchError ? error.code : 'transport';
        return { index, ok: false as const, code, error: error instanceof SearchError ? error.message : 'Search could not complete.', retryable: ['transport', 'rate_limit', 'invalid_response'].includes(code) };
      }
    }));
    return { searches, ...indexedEvidence(), credits: searches.every(item => item.ok && item.credits !== null) ? searches.reduce((total, item) => total + (item.ok ? item.credits ?? 0 : 0), 0) : null, cost: null };
  }
  async search(query: string, count: number, signal: AbortSignal): Promise<WebSearchResponse> {
    if (!query.trim() || query.length > 1000 || !Number.isInteger(count) || count < 1 || count > 10) throw new SearchError('invalid_response', 'Use a query up to 1000 characters and between 1 and 10 results.');
    if (signal.aborted) throw new SearchError('cancelled', 'Search stopped.');
    const credentials = this.credentials;
    try { await credentials.load(); } catch { throw new SearchError('authentication', 'The saved search key could not be opened. Reconnect Serper.'); }
    if (!credentials.configured()) throw new SearchError('not_configured', 'Connect Serper in web search settings before searching.');
    const requestKey = credentials.get();
    const redact = (value: string) => value.replaceAll(requestKey, '[redacted]');
    let response: Response;
    try { response = await this.fetcher('https://google.serper.dev/search', { method: 'POST', redirect: 'error',
      headers: { 'X-API-KEY': requestKey, 'Content-Type': 'application/json' }, body: JSON.stringify({ q: query.trim(), num: count }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) }); }
    catch { throw new SearchError(signal.aborted ? 'cancelled' : 'transport', signal.aborted ? 'Search stopped.' : 'The search provider could not be reached.'); }
    if (response.status === 401 || response.status === 403) throw new SearchError('authentication', 'Serper rejected the API key. Check it in search settings.');
    if (response.status === 402) throw new SearchError('quota', 'Serper search credits are exhausted. Check the provider account.');
    if (response.status === 429) throw new SearchError('rate_limit', 'Serper limited this request. Check search credits and try again later.');
    if (!response.ok) throw new SearchError('transport', `Serper could not complete the search, HTTP ${response.status}.`);
    let body: unknown;
    try {
      let size = 0; const chunks: Uint8Array[] = [];
      if (!response.body) throw new Error('No body');
      for await (const chunk of response.body) { signal.throwIfAborted(); size += chunk.length; if (size > 1024 * 1024) throw new Error('Large body'); chunks.push(chunk); }
      body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch { throw new SearchError(signal.aborted ? 'cancelled' : 'invalid_response', signal.aborted ? 'Search stopped.' : 'Serper returned an unreadable response.'); }
    if (!body || typeof body !== 'object' || !('organic' in body) || !Array.isArray(body.organic)) throw new SearchError('invalid_response', 'Serper returned an unexpected search format.');
    const results = [];
    for (const item of body.organic.slice(0, count)) {
      if (!item || typeof item !== 'object' || typeof item.title !== 'string' || typeof item.link !== 'string' || item.snippet !== undefined && typeof item.snippet !== 'string') throw new SearchError('invalid_response', 'Serper returned an invalid search result.');
      let url: URL; try { url = new URL(item.link); } catch { throw new SearchError('invalid_response', 'Serper returned an invalid result URL.'); }
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new SearchError('invalid_response', 'Serper returned an unsupported result URL.');
      results.push({ title: redact(item.title).slice(0, 300), url: redact(url.href).slice(0, 4000), snippet: redact(item.snippet ?? '').slice(0, 2000) });
    }
    const credits = 'credits' in body && typeof body.credits === 'number' && Number.isFinite(body.credits) && body.credits >= 0 ? body.credits : null;
    return { provider: 'serper', query: redact(query.trim()), retrievedAt: new Date().toISOString(), results, credits, cost: null, ...indexedEvidence() };
  }
}
