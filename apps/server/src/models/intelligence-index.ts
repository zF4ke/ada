import { join } from 'node:path';
import { readStoredFile, writeStoredFile } from '../../../../packages/security/src/files.ts';
import { findIntelligence, type IntelligenceEntry, type IntelligenceState } from '../../../../packages/protocol/src/intelligence.ts';
import type { IntelligenceScore } from '../../../../packages/protocol/src/models.ts';
import { ModelCredentials } from './credentials.ts';

const endpoint = 'https://artificialanalysis.ai/api/v2/data/llms/models';
/** The free API allows 1,000 requests a day and asks clients to cache. One fetch a day is plenty. */
export const intelligenceLifetime = 24 * 60 * 60_000;
type Cache = { version: 1; observedAt: string; models: IntelligenceEntry[] };

export function parseIntelligence(body: unknown): IntelligenceEntry[] {
  const data = body && typeof body === 'object' ? (body as { data?: unknown }).data : undefined;
  if (!Array.isArray(data)) throw new Error('Artificial Analysis returned an unexpected model list.');
  return data.flatMap(raw => {
    if (!raw || typeof raw !== 'object') return [];
    const model = raw as Record<string, unknown>, evaluations = model.evaluations as Record<string, unknown> | undefined, creator = model.model_creator as Record<string, unknown> | undefined;
    const value = evaluations?.artificial_analysis_intelligence_index;
    if (typeof model.slug !== 'string' || typeof model.name !== 'string' || typeof value !== 'number' || !Number.isFinite(value)) return [];
    return [{ slug: model.slug, name: model.name, creator: typeof creator?.slug === 'string' ? creator.slug : '', value }];
  });
}

/** Scores survive restarts and failed refreshes. A failed fetch keeps the last list. */
export class IntelligenceIndex {
  private cache: Cache | undefined;
  private error?: string;
  private refreshing?: Promise<void>;
  constructor(private readonly directory: string, private readonly transport: typeof fetch = fetch,
    private readonly credentials = new ModelCredentials(directory, process.env.ARTIFICIAL_ANALYSIS_API_KEY, 'artificialanalysis'), private readonly now = Date.now) {}
  private get path() { return join(this.directory, 'intelligence-index.json'); }
  async load() {
    try { await this.credentials.load(); } catch { this.error = 'The saved Artificial Analysis key could not be opened. Enter it again.'; }
    try {
      const value = JSON.parse((await readStoredFile(this.path, 8 * 1024 * 1024)).toString('utf8')) as Cache;
      if (value.version === 1 && Array.isArray(value.models) && typeof value.observedAt === 'string') this.cache = value;
    } catch { /* No cache yet, or an unreadable one: the next refresh replaces it. */ }
  }
  state(): IntelligenceState {
    return { provider: 'artificialanalysis', configured: this.credentials.configured(), observedAt: this.cache?.observedAt ?? null, models: this.cache?.models.length ?? 0, ...(this.error ? { error: this.error } : {}) };
  }
  async connect(input: unknown) {
    if (!input || typeof input !== 'object' || !('key' in input)) throw new Error('Enter an Artificial Analysis API key.');
    await this.credentials.set(input.key); await this.credentials.load(); this.error = undefined;
    await this.refresh(true); return this.state();
  }
  /** Fetches when the list is older than a day, or when forced after a key change. */
  refresh(force = false) {
    if (!this.credentials.configured()) return Promise.resolve();
    if (!force && this.cache && this.now() - Date.parse(this.cache.observedAt) < intelligenceLifetime) return Promise.resolve();
    return this.refreshing ??= this.fetch().finally(() => { this.refreshing = undefined; });
  }
  private async fetch() {
    try {
      const response = await this.transport(endpoint, { headers: { 'x-api-key': this.credentials.get() }, signal: AbortSignal.timeout(20_000), redirect: 'error' });
      if (response.status === 401 || response.status === 403) throw new Error('Artificial Analysis rejected the API key.');
      if (!response.ok) throw new Error('Artificial Analysis scores could not be refreshed. Ada keeps the last scores.');
      const models = parseIntelligence(await response.json());
      if (!models.length) throw new Error('Artificial Analysis returned no scores. Ada keeps the last scores.');
      this.cache = { version: 1, observedAt: new Date(this.now()).toISOString(), models };
      await writeStoredFile(this.path, Buffer.from(JSON.stringify(this.cache)));
      this.error = undefined;
    } catch (error) { this.error = error instanceof Error ? error.message : 'Artificial Analysis scores could not be refreshed.'; }
  }
  score(id: string, name?: string, effort?: string): IntelligenceScore | null {
    const entry = this.cache && findIntelligence(this.cache.models, id, name, effort);
    return entry ? { value: entry.value, benchmark: 'Artificial Analysis Intelligence Index', version: null, reasoning: null, modelRevision: entry.slug, source: endpoint, observedAt: this.cache!.observedAt } : null;
  }
}
