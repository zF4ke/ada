import { EventEmitter } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import type { Persistence } from '../persistence.ts';
import type { ModelService } from '../models/service.ts';
import type { RetrievalQuery } from '../../../../packages/protocol/src/retrieval.ts';
import { packSegments, segmentRepresentation } from './segments.ts';
import { segmentInWorker } from '../text-processing.ts';
import { recoverEmbedding, transientEmbeddingFailure, embeddingRecoveryPolicy } from './recovery.ts';

type Models = Pick<ModelService, 'state' | 'embed'> & { on(event: 'configuration', listener: () => void): unknown; off(event: 'configuration', listener: () => void): unknown };
export class SemanticIndex extends EventEmitter {
  private lifetime = new AbortController();
  private configuration = new AbortController();
  private configurationKey = '';
  private running?: Promise<void>;
  private queries = new Map<string, { promise: Promise<RetrievalQuery['embedding']>; controller: AbortController; users: number }>();
  private pendingQueries = new Set<Promise<RetrievalQuery['embedding']>>();
  private dirty = false;
  private suspended = false;
  private error?: string;
  constructor(private readonly persistence: Persistence, private readonly models: Models) { super(); }
  private changed = () => {
    const key = JSON.stringify(this.models.state().configuration.embedding);
    if (this.configurationKey !== key) { this.configuration.abort(); this.configuration = new AbortController(); this.configurationKey = key; }
    this.kick();
  };
  async initialize() { await this.persistence.indexing('recover'); this.models.on('configuration', this.changed); this.changed(); }
  kick() {
    if (this.lifetime.signal.aborted || this.suspended) return;
    this.dirty = true; if (this.running) return;
    this.running = this.run().catch(error => { this.error = error instanceof Error ? error.message : 'Indexing failed.'; this.emit('change'); }).finally(() => {
      this.running = undefined;
      if (this.dirty && !this.lifetime.signal.aborted) this.kick();
    });
  }
  private async run() {
    do {
      this.dirty = false;
      const state = this.models.state(), configured = state.configuration.embedding;
      if (!configured || !(state.connections?.openrouter ?? state.configured)) return;
      const signal = AbortSignal.any([this.lifetime.signal, this.configuration.signal]);
      while (!signal.aborted && !this.suspended) {
        const plan = await this.persistence.indexing('plan', configured.generation);
        if (!plan.batch) {
          for (const source of plan.sources ?? []) {
            try {
              const segments = await segmentInWorker(source.body, signal);
              await this.persistence.indexing('project', configured.generation, source.revisionId, source.hash, segments);
            } catch (error) {
              if (signal.aborted) break;
              await this.persistence.indexing('project', configured.generation, source.revisionId, source.hash, [], error instanceof Error ? error.message : 'Source segmentation failed.');
            }
          }
          if (plan.more) continue; break;
        }
        try {
          signal.throwIfAborted();
          const batch = await this.persistence.indexing('begin', plan.batch.id);
          let current = batch;
          const result = await recoverEmbedding(async attempt => {
            if (attempt) {
              await this.persistence.indexing('retireBatch', current.id);
              current = await this.persistence.indexing('replacementBatch', current.id);
            }
            try { return await this.models.embed(current.id, current.input, signal, configured.generation); }
            catch (error) { await this.persistence.indexing('fail', current.id, error instanceof Error ? error.message : 'Embedding failed.'); throw error; }
          }, signal);
          await this.persistence.indexing('finishLatest', batch.id, result.generation, result.vectors);
          this.error = undefined;
        } catch (error) {
          await this.persistence.indexing('fail', plan.batch.id, error instanceof Error ? error.message : 'Embedding failed.');
        }
        this.emit('change');
      }
    } while (this.dirty && !this.lifetime.signal.aborted && !this.suspended);
  }
  async query(request: RetrievalQuery, signal: AbortSignal): Promise<RetrievalQuery> {
    const state = this.models.state(), configured = state.configuration.embedding;
    if (!configured || !(state.connections?.openrouter ?? state.configured) || !request.text) return request;
    const generation = configured.generation, hash = createHash('sha256').update(segmentRepresentation).update(request.text).digest('hex'), key = `${generation}:${hash}`;
    signal.throwIfAborted();
    let shared = this.queries.get(key);
    if (!shared) {
      const controller = new AbortController(), lifetime = AbortSignal.any([this.lifetime.signal, this.configuration.signal, controller.signal]);
      shared = { promise: this.embedQuery(generation, hash, request.text, lifetime), controller, users: 0 };
      this.queries.set(key, shared);
      this.pendingQueries.add(shared.promise);
      const entry = shared;
      void shared.promise.finally(() => { this.pendingQueries.delete(entry.promise); if (this.queries.get(key) === entry) this.queries.delete(key); }).catch(() => {});
    }
    shared.users++;
    let cancelled: () => void = () => {};
    const stop = new Promise<never>((_, reject) => { cancelled = () => reject(signal.reason); signal.addEventListener('abort', cancelled, { once: true }); });
    try {
      const embedding = await Promise.race([shared.promise, stop]); signal.throwIfAborted(); return { ...request, embedding };
    } catch (error) {
      signal.throwIfAborted(); return { ...request, semanticError: error instanceof Error ? error.message : 'Semantic retrieval is unavailable.' };
    } finally {
      signal.removeEventListener('abort', cancelled);
      if (--shared.users === 0) { shared.controller.abort(); if (this.queries.get(key) === shared) this.queries.delete(key); }
    }
  }
  private async embedQuery(generation: string, hash: string, text: string, signal: AbortSignal): Promise<RetrievalQuery['embedding']> {
    await this.persistence.indexing('generation', generation);
    const existing = await this.persistence.indexing('query', generation, hash);
    signal.throwIfAborted();
    if (existing && !existing.error) return { generation, vectors: existing.vectors };
    if (existing?.error && (!existing.retryable || existing.retryAt && Date.parse(existing.retryAt) > Date.now())) throw new Error(existing.error);
    const vectors: number[][] = [], attempts: string[] = [...(existing?.attempts ?? [])];
    try {
      const batches = packSegments(await segmentInWorker(text, signal));
      for (const [ordinal, batch] of batches.entries()) {
        signal.throwIfAborted();
        const segmentHash = createHash('sha256').update(JSON.stringify(batch.map(segment => segment.text))).digest('hex');
        const cached = await this.persistence.indexing('querySegment', generation, hash, ordinal, segmentHash);
        if (cached) { vectors.push(...cached.vectors); attempts.push(...cached.attempts); continue; }
        const result = await recoverEmbedding(async () => {
          const id = randomUUID(); attempts.push(id);
          const embedded = await this.models.embed(id, batch.map(segment => segment.text), signal, generation);
          if (embedded.generation !== generation) throw new Error('Query generation changed.');
          return embedded;
        }, signal);
        await this.persistence.indexing('saveQuerySegment', generation, hash, ordinal, segmentHash, result.vectors, attempts.slice());
        vectors.push(...result.vectors);
      }
      const saved = await this.persistence.indexing('saveQuery', generation, hash, vectors, attempts);
      signal.throwIfAborted();
      return { generation, vectors: saved.vectors };
    } catch (error) {
      if (!signal.aborted) await this.persistence.indexing('saveQuery', generation, hash, [], attempts, error instanceof Error ? error.message : 'Query embedding failed.', transientEmbeddingFailure(error), new Date(Date.now() + embeddingRecoveryPolicy.cooldownMs).toISOString());
      throw error;
    }
  }
  async status() {
    const configuration = this.models.state().configuration.embedding;
    return configuration ? { ...(await this.persistence.indexing('status', configuration.generation)), running: Boolean(this.running), ...(this.error ? { error: this.error } : {}) } : null;
  }
  async retry() {
    const generation = this.models.state().configuration.embedding?.generation;
    if (generation) await this.persistence.indexing('retry', generation);
    this.error = undefined; this.kick();
  }
  async suspend() { this.suspended = true; await this.running; }
  resumeScheduling() { this.suspended = false; this.kick(); }
  async close() {
    this.models.off('configuration', this.changed); this.lifetime.abort();
    await Promise.allSettled([this.running, ...this.pendingQueries].filter(value => value !== undefined));
  }
}
