import { join } from 'node:path';
import { readStoredFile, writeStoredFile } from '../../../../packages/security/src/files.ts';
import type { ModelMetadata, IntelligenceScore } from '../../../../packages/protocol/src/models.ts';

type Remembered = { name: string; modalities: string[]; endpoints: ModelMetadata['endpoints']; intelligence: IntelligenceScore | null; observedAt: string };
type File = { version: 1; models: Record<string, Remembered> };

/**
 * The last good OpenRouter prices and score for each model, for display only.
 * Admission still verifies fresh prices before any paid request.
 */
export class CatalogMemory {
  private models: Record<string, Remembered> = {};
  private writing: Promise<void> = Promise.resolve();
  constructor(private readonly directory: string) {}
  private get path() { return join(this.directory, 'model-catalog-memory.json'); }
  async load() {
    try {
      const value = JSON.parse((await readStoredFile(this.path, 8 * 1024 * 1024)).toString('utf8')) as File;
      if (value.version === 1 && value.models && typeof value.models === 'object') this.models = value.models;
    } catch { /* First run or unreadable memory: start empty. */ }
  }
  /** Keep prices that were published and a score that was reported. Gaps never erase earlier values. */
  remember(entries: ModelMetadata[]) {
    let changed = false;
    for (const entry of entries) {
      if (entry.error || entry.errorCode || !entry.observedAt) continue;
      const prior = this.models[entry.id];
      const priced = entry.endpoints.filter(endpoint => endpoint.price.input !== null && endpoint.price.output !== null);
      const next = { name: entry.name, modalities: entry.modalities, endpoints: priced.length ? priced : prior?.endpoints ?? [], intelligence: entry.intelligence ?? prior?.intelligence ?? null, observedAt: entry.observedAt };
      if (JSON.stringify(next) !== JSON.stringify(prior)) { this.models[entry.id] = next; changed = true; }
    }
    if (changed) { const bytes = Buffer.from(JSON.stringify({ version: 1, models: this.models } satisfies File)); this.writing = this.writing.then(() => writeStoredFile(this.path, bytes)).catch(() => {}); }
  }
  /** Fill unpublished prices and missing scores from memory. An unfetched model shows its last known values. */
  present(entry: ModelMetadata): ModelMetadata {
    const prior = this.models[entry.id];
    if (!prior) return entry;
    const endpoints = entry.endpoints.length ? entry.endpoints.map(endpoint => {
      const known = prior.endpoints.find(item => item.provider === endpoint.provider);
      return known && (endpoint.price.input === null || endpoint.price.output === null) ? { ...endpoint, price: { ...endpoint.price, input: endpoint.price.input ?? known.price.input, output: endpoint.price.output ?? known.price.output } } : endpoint;
    }) : entry.errorCode ? entry.endpoints : prior.endpoints;
    return { ...entry, endpoints, intelligence: entry.intelligence ?? prior.intelligence, ...(entry.observedAt ? {} : { observedAt: prior.observedAt }) };
  }
  /** Remembered models the live catalog has not loaded yet. They stay marked unverified, so they cannot authorize a route. */
  unloaded(ids: string[], loaded: ModelMetadata[]): ModelMetadata[] {
    return ids.filter(id => this.models[id] && !loaded.some(entry => entry.id === id)).map(id => {
      const prior = this.models[id]!;
      return { id, name: prior.name, observedAt: prior.observedAt, modalities: prior.modalities, endpoints: prior.endpoints, intelligence: prior.intelligence, error: 'Metadata unavailable' };
    });
  }
  flush() { return this.writing; }
}
