import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { modelChoices, embeddingCandidate, type ModelAttempt, type ModelConfiguration, type ModelState } from '../../../../packages/protocol/src/models.ts';
import type { Persistence } from '../persistence.ts';
import { ModelCatalog, isFree } from './catalog.ts';
import { ModelCredentials } from './credentials.ts';
import { ModelError, object, strings } from './json.ts';
import { OpenRouter, unknownUsage, mergeUsage } from './openrouter.ts';
import { parseModelRequest } from './request.ts';

export function defaultConfiguration(): ModelConfiguration {
  return { version: 1, selected: modelChoices[0].id, routes: [{ model: modelChoices[0].id, providers: ['modelrun/fp4'], charging: 'free' }], embedding: null };
}
export function validateConfiguration(raw: unknown): ModelConfiguration {
  const value = object(raw);
  if (value.version !== 1 || typeof value.selected !== 'string' || !Array.isArray(value.routes)) throw new ModelError('invalid_configuration', 'Invalid model settings.');
  const identities = new Set<string>();
  const routes = value.routes.map(raw => {
    const route = object(raw), choice = modelChoices.find(choice => choice.id === route.model);
    if (!choice || identities.has(choice.id) || route.charging !== (choice.free ? 'free' : 'paid') || !Array.isArray(route.providers) ||
      !route.providers.length || !route.providers.every(value => typeof value === 'string' && /^[a-z0-9./_-]+$/i.test(value)) || new Set(route.providers).size !== route.providers.length) {
      throw new ModelError('invalid_configuration', 'Choose an available model and explicit provider route.');
    }
    identities.add(choice.id);
    return { model: choice.id, providers: strings(route.providers), charging: choice.free ? 'free' as const : 'paid' as const };
  });
  if (!identities.has(value.selected)) throw new ModelError('invalid_configuration', 'The selected model must be enabled.');
  let embedding: ModelConfiguration['embedding'] = null;
  if (value.embedding !== null) {
    const raw = object(value.embedding);
    if (raw.model !== embeddingCandidate || !Number.isSafeInteger(raw.dimensions) || Number(raw.dimensions) < 1 || Number(raw.dimensions) > 1536 ||
      typeof raw.generation !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(raw.generation) || !Array.isArray(raw.providers) || !raw.providers.length ||
      !raw.providers.every(value => typeof value === 'string' && /^[a-z0-9./_-]+$/i.test(value)) || new Set(raw.providers).size !== raw.providers.length) throw new ModelError('invalid_configuration', 'Invalid embedding generation.');
    embedding = { model: embeddingCandidate, dimensions: Number(raw.dimensions), generation: raw.generation, providers: strings(raw.providers) };
  }
  return { version: 1, selected: value.selected, routes, embedding };
}

export class ModelService extends EventEmitter {
  private configuration = defaultConfiguration();
  private credentials: ModelCredentials;
  private active = new Map<string, { controller: AbortController; done: Promise<void> }>();
  private verified = new Set<string>();
  private credentialError?: string;
  private storageFailed = false;
  private readonly lifetime = new AbortController();
  private readonly preparing = new Set<Promise<unknown>>();
  private track<T>(operation: () => Promise<T>): Promise<T> {
    const pending = operation(); this.preparing.add(pending);
    void pending.then(() => this.preparing.delete(pending), () => this.preparing.delete(pending));
    return pending;
  }
  constructor(private readonly persistence: Persistence, directory: string, readonly catalog = new ModelCatalog(), private readonly adapter = new OpenRouter(), credentials = new ModelCredentials(directory)) {
    super(); this.credentials = credentials;
  }
  async initialize() {
    this.configuration = validateConfiguration(await this.persistence.modelConfiguration() ?? defaultConfiguration());
    await this.persistence.recoverModelAttempts();
    try { await this.credentials.load(); } catch { this.credentialError = 'The saved API key could not be opened. Reconnect OpenRouter.'; }
  }
  state(): ModelState { return { configuration: structuredClone(this.configuration), catalog: this.catalog.read(), embeddingMetadata: this.catalog.readEmbedding(), configured: this.credentials.configured(), liveVerified: [...this.verified] }; }
  async refresh() { await this.catalog.refresh(); return this.state(); }
  async configure(raw: unknown) {
    const configuration = validateConfiguration(raw);
    for (const route of configuration.routes) {
      // Choosing an already enabled route works offline. Dispatch still checks fresh evidence.
      if (JSON.stringify(this.configuration.routes.find(prior => prior.model === route.model)) === JSON.stringify(route)) continue;
      const metadata = this.catalog.read().find(entry => entry.id === route.model);
      if (!metadata || metadata.error || route.providers.some(provider => !metadata.endpoints.some(endpoint => endpoint.provider === provider && (route.charging !== 'free' || isFree(endpoint))))) {
        throw new ModelError('metadata_unavailable', 'Refresh model information before changing its route.');
      }
    }
    if (configuration.embedding && JSON.stringify(configuration.embedding) !== JSON.stringify(this.configuration.embedding)) {
      const prior = this.configuration.embedding;
      if (prior?.generation === configuration.embedding.generation && (prior.model !== configuration.embedding.model || prior.dimensions !== configuration.embedding.dimensions)) throw new ModelError('generation_conflict', 'A different embedding space requires a new generation.');
      await this.catalog.admitEmbedding(configuration.embedding);
    }
    await this.persistence.saveModelConfiguration(configuration); this.configuration = configuration; this.emit('configuration'); return this.state();
  }
  async connect(key: unknown) { await this.credentials.set(key); this.credentialError = undefined; this.verified.clear(); this.emit('configuration'); return this.state(); }
  invoke(raw: unknown, signal?: AbortSignal) {
    return this.track(() => this.prepare(raw, AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])])));
  }
  private async prepare(raw: unknown, signal: AbortSignal) {
    if (this.storageFailed) throw new ModelError('storage_unavailable', 'Model attempt storage is unavailable. Restart Ada after checking local storage.');
    const input = parseModelRequest(raw);
    const { messages, tools } = input;
    const fingerprint = createHash('sha256').update(JSON.stringify({ model: input.model, messages, tools: tools ?? [] })).digest('hex');
    const previous = await this.persistence.modelAttempt(input.id);
    if (previous) return (await this.persistence.beginModelAttempt(previous, fingerprint)).attempt;
    signal.throwIfAborted();
    if (this.credentialError) throw new ModelError('credentials_unavailable', this.credentialError);
    const key = this.credentials.get();
    const configuration = structuredClone(this.configuration);
    const provider = await this.catalog.admit(configuration, input.model, { tools: Boolean(tools?.length), images: messages.some(message => Array.isArray(message.content) && message.content.some(part => part.type === 'image_url')) });
    signal.throwIfAborted();
    const route = configuration.routes.find(route => route.model === input.model)!;
    const metadata = this.catalog.read().find(model => model.id === input.model)!;
    const { attempt, created } = await this.persistence.beginModelAttempt({ id: input.id, model: input.model, startedAt: new Date().toISOString(), status: 'running', text: '', usage: unknownUsage(), route: { configuration: route, metadata } }, fingerprint);
    if (!created) return attempt;
    const controller = new AbortController();
    const done = this.run(attempt, { model: input.model, messages, tools, provider }, key, AbortSignal.any([signal, controller.signal]))
      .catch(() => { this.storageFailed = true; })
      .finally(() => this.active.delete(attempt.id));
    this.active.set(attempt.id, { controller, done });
    return attempt;
  }
  private async run(attempt: ModelAttempt, request: Parameters<OpenRouter['chat']>[0], key: string, signal: AbortSignal) {
    try {
      signal.throwIfAborted();
      for await (const event of this.adapter.chat(request, key, signal)) {
        if (event.kind === 'identity') attempt.providerId = event.id;
        if (event.kind === 'text') attempt.text += event.text;
        if (event.kind === 'usage') attempt.usage = mergeUsage(attempt.usage, event.usage);
        if (event.kind === 'result') {
          attempt.status = event.status; attempt.continuation = event.continuation; attempt.tools = event.tools;
          attempt.finishReason = event.finishReason; attempt.nativeFinishReason = event.nativeFinishReason;
          attempt.accountingPending = Boolean(attempt.providerId && attempt.usage.cost === null);
          if (event.status === 'complete' && attempt.text) this.verified.add(attempt.model);
        }
        await this.persistence.saveModelAttempt(attempt); this.emit('attempt', structuredClone(attempt));
      }
    } catch (error) {
      attempt.status = signal.aborted ? 'interrupted' : 'failed';
      attempt.error = signal.aborted ? 'Stopped. Any partial output and known usage are retained.' : error instanceof ModelError ? error.message : 'The model connection failed. Partial output and known usage are retained.';
      if (!signal.aborted && error instanceof ModelError) attempt.failure = { code: error.code, retryable: error.retryable, ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }) };
    } finally {
      attempt.endedAt = new Date().toISOString();
      attempt.accountingPending = Boolean(attempt.providerId && attempt.usage.cost === null);
      await this.persistence.saveModelAttempt(attempt); this.emit('attempt', structuredClone(attempt));
      if (attempt.providerId && attempt.accountingPending) {
        try {
          attempt.usage = mergeUsage(attempt.usage, await this.adapter.usage(attempt.providerId, key, AbortSignal.timeout(5000)));
        } catch { /* Unavailable accounting remains unknown. Never repeat inference to recover cost. */ }
        attempt.accountingPending = false;
        await this.persistence.saveModelAttempt(attempt); this.emit('attempt', structuredClone(attempt));
      }
    }
  }
  attempt(id: string) { return this.persistence.modelAttempt(id); }
  embed(id: string, input: string[], signal: AbortSignal, expectedGeneration?: string) {
    return this.track(() => this.prepareEmbedding(id, input, AbortSignal.any([signal, this.lifetime.signal]), expectedGeneration));
  }
  private async prepareEmbedding(id: string, input: string[], signal: AbortSignal, expectedGeneration?: string) {
    signal.throwIfAborted();
    if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) || !Array.isArray(input) || !input.length || !input.every(value => typeof value === 'string' && value.length)) throw new ModelError('invalid_request', 'Invalid embedding request.');
    if (this.storageFailed) throw new ModelError('storage_unavailable', 'Model attempt storage is unavailable.');
    const configuration = this.configuration.embedding;
    if (!configuration) throw new ModelError('embedding_unavailable', 'Enable an embedding model separately from chat.');
    if (expectedGeneration && configuration.generation !== expectedGeneration) throw new ModelError('generation_conflict', 'Embedding configuration changed before dispatch.');
    const provider = await this.catalog.admitEmbedding(configuration);
    signal.throwIfAborted();
    const fingerprint = createHash('sha256').update(JSON.stringify({ configuration, input })).digest('hex');
    if (await this.persistence.modelAttempt(id)) throw new ModelError('embedding_attempt_exists', 'This embedding attempt has already been recorded. Reconcile it before starting another.');
    const { attempt, created } = await this.persistence.beginModelAttempt({ id, model: configuration.model, startedAt: new Date().toISOString(), status: 'running', text: '', usage: unknownUsage() }, fingerprint);
    if (!created) throw new ModelError('embedding_attempt_exists', 'This embedding attempt is already reserved.');
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    const running = (async () => {
      try {
        combined.throwIfAborted();
        const result = await this.adapter.embed({ ...configuration, input, provider }, this.credentials.get(), combined);
        attempt.status = 'complete'; attempt.usage = result.usage;
        // Vector storage belongs to the knowledge index; the attempt retains its space identity.
        attempt.continuation = { generation: configuration.generation, dimensions: configuration.dimensions };
        return result;
      } catch (error) { attempt.status = combined.aborted ? 'interrupted' : 'failed'; throw error; }
      finally {
        attempt.endedAt = new Date().toISOString();
        try { await this.persistence.saveModelAttempt(attempt); } catch (error) { this.storageFailed = true; throw error; }
      }
    })();
    const done = running.then(() => undefined, () => undefined).finally(() => this.active.delete(id));
    this.active.set(id, { controller, done });
    return running;
  }
  cancel(id: string) { this.active.get(id)?.controller.abort(); }
  async close() {
    this.lifetime.abort();
    for (const task of this.active.values()) task.controller.abort();
    await Promise.allSettled([...this.preparing]);
    await Promise.allSettled([...this.active.values()].map(task => task.done));
  }
}
