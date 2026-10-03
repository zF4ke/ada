import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { modelChoices, allModelChoices, zenChoice, cliChoice, isCliModel, isCodexModel, codexModelName, codexEffortsFor, embeddingCandidate, isLocalModel, localChoice, type ModelAttempt, type ModelConfiguration, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { CodexRoute } from '../codex/route.ts';
import type { Persistence } from '../persistence.ts';
import { ModelCatalog, isFree } from './catalog.ts';
import { ModelCredentials } from './credentials.ts';
import { ModelError, ToolProposalError, object, strings } from './json.ts';
import { OpenRouter, unknownUsage, mergeUsage } from './openrouter.ts';
import { OpenCodeCli, cliCatalogEntry } from './opencode-cli.ts';
import { parseModelRequest } from './request.ts';
import { Zen } from './zen.ts';
import { LocalModels, localMetadata, validateLocalConfiguration } from './local.ts';
import { ZenCatalog } from './zen-catalog.ts';
import type { ModelStreamEvent } from './stream.ts';
import { AccountingReconciler } from './accounting.ts';
import { supportsAccounting } from './accounting-store.ts';

export function defaultConfiguration(): ModelConfiguration {
  return { version: 1, selected: modelChoices[0].id, routes: [{ model: modelChoices[0].id, providers: ['modelrun/fp4'], charging: 'free' }], embedding: null };
}
export function validateConfiguration(raw: unknown): ModelConfiguration {
  const value = object(raw);
  // The direct Zen row left the picker; saved Zen free routes become the CLI free route for the same model.
  for (const route of Array.isArray(value.routes) ? value.routes : []) {
    const entry = object(route);
    if (entry.model === zenChoice.id) { entry.model = cliChoice.id; entry.providers = ['opencodecli']; entry.charging = 'free'; }
  }
  if (value.selected === zenChoice.id) value.selected = cliChoice.id;
  if (value.version !== 1 || typeof value.selected !== 'string' || !Array.isArray(value.routes)) throw new ModelError('invalid_configuration', 'Invalid model settings.');
  const identities = new Set<string>();
  const routes = value.routes.map(raw => {
    const route = object(raw), choice = allModelChoices.find(choice => choice.id === route.model);
    if (!choice || identities.has(choice.id) || route.charging !== (isLocalModel(choice.id) ? 'local' : isCodexModel(choice.id) ? 'subscription' : choice.free ? 'free' : 'paid') || !Array.isArray(route.providers) ||
      !route.providers.length || !route.providers.every(value => typeof value === 'string' && /^[a-z0-9./_-]+$/i.test(value)) || new Set(route.providers).size !== route.providers.length) {
      throw new ModelError('invalid_configuration', 'Choose an available model and explicit provider route.');
    }
    identities.add(choice.id);
    if (choice.id === cliChoice.id && (route.providers.length !== 1 || route.providers[0] !== 'opencodecli')) throw new ModelError('invalid_configuration', 'Use the exact CLI free route.');
    if (isLocalModel(choice.id) && (route.providers.length !== 1 || route.providers[0] !== 'local')) throw new ModelError('invalid_configuration', 'Use the exact local server route.');
    if (isCodexModel(choice.id) && (route.providers.length !== 1 || route.providers[0] !== 'codex')) throw new ModelError('invalid_configuration', 'Use the exact Codex subscription route.');
    if (route.effort !== undefined && (!isCodexModel(choice.id) || !codexEffortsFor(choice.id).includes(route.effort as never))) throw new ModelError('invalid_configuration', 'This reasoning level is unavailable for the selected model.');
    return { model: choice.id, providers: strings(route.providers), charging: isLocalModel(choice.id) ? 'local' as const : isCodexModel(choice.id) ? 'subscription' as const : choice.free ? 'free' as const : 'paid' as const,
      ...(route.effort ? { effort: route.effort as import('../../../../packages/protocol/src/models.ts').CodexEffort } : {}) };
  });
  const local = value.local === undefined ? undefined : validateLocalConfiguration(value.local);
  if (identities.has(localChoice.id) && !local) throw new ModelError('invalid_configuration', 'Configure the local server and model before enabling it.');
  if (!identities.has(value.selected)) throw new ModelError('invalid_configuration', 'The selected model must be enabled.');
  let embedding: ModelConfiguration['embedding'] = null;
  if (value.embedding !== null) {
    const raw = object(value.embedding);
    if (raw.model !== embeddingCandidate || !Number.isSafeInteger(raw.dimensions) || Number(raw.dimensions) < 1 || Number(raw.dimensions) > 1536 ||
      typeof raw.generation !== 'string' || !/^[a-z0-9_-]{1,128}$/i.test(raw.generation) || !Array.isArray(raw.providers) || !raw.providers.length ||
      !raw.providers.every(value => typeof value === 'string' && /^[a-z0-9./_-]+$/i.test(value)) || new Set(raw.providers).size !== raw.providers.length) throw new ModelError('invalid_configuration', 'Invalid embedding generation.');
    embedding = { model: embeddingCandidate, dimensions: Number(raw.dimensions), generation: raw.generation, providers: strings(raw.providers) };
  }
  if (value.zenPolicy !== undefined && (typeof value.zenPolicy !== 'string' || !/^[a-f0-9]{64}$/.test(value.zenPolicy))) throw new ModelError('invalid_configuration', 'Invalid Zen data-use revision.');
  let zenCharge: ModelConfiguration['zenCharge'];
  if (value.zenCharge !== undefined) {
    const charge = object(value.zenCharge);
    if (typeof charge.attemptId !== 'string' || typeof charge.cost !== 'string' || !/^\d+(?:\.\d+)?$/.test(charge.cost) || typeof charge.observedAt !== 'string' || !Number.isFinite(Date.parse(charge.observedAt))) throw new ModelError('invalid_configuration', 'Invalid Zen billing review.');
    zenCharge = { attemptId: charge.attemptId, cost: charge.cost, observedAt: charge.observedAt };
  }
  return { version: 1, selected: value.selected, routes, embedding, ...(local ? { local } : {}), ...(typeof value.zenPolicy === 'string' ? { zenPolicy: value.zenPolicy } : {}), ...(zenCharge ? { zenCharge } : {}) };
}

export class ModelService extends EventEmitter {
  private configuration = defaultConfiguration();
  private credentials: ModelCredentials;
  private active = new Map<string, { controller: AbortController; done: Promise<void>; model: string }>();
  private verified = new Set<string>();
  private credentialError?: string;
  private zenCredentialError?: string;
  private zenBlocked = false;
  private readonly zen: { catalog: ZenCatalog; adapter: Zen; credentials: ModelCredentials };
  private readonly codex: CodexRoute;
  private readonly cli: OpenCodeCli;
  private storageFailed = false;
  private readonly local: LocalModels;
  private localState: ModelState['local'] = { models: [] };
  private readonly lifetime = new AbortController();
  private readonly preparing = new Set<Promise<unknown>>();
  private configurationWrites: Promise<unknown> = Promise.resolve();
  private readonly accounting: AccountingReconciler;
  private changeConfiguration<T>(change: () => Promise<T>): Promise<T> {
    const pending = this.configurationWrites.then(change); this.configurationWrites = pending.catch(() => undefined); return pending;
  }
  private track<T>(operation: () => Promise<T>): Promise<T> {
    const pending = operation(); this.preparing.add(pending);
    void pending.then(() => this.preparing.delete(pending), () => this.preparing.delete(pending));
    return pending;
  }
  constructor(private readonly persistence: Persistence, directory: string, readonly catalog = new ModelCatalog(), private readonly adapter = new OpenRouter(), credentials = new ModelCredentials(directory), zen?: { catalog: ZenCatalog; adapter: Zen; credentials: ModelCredentials }, cli?: OpenCodeCli, local = new LocalModels()) {
    super(); this.credentials = credentials; this.codex = new CodexRoute(directory); this.cli = cli ?? new OpenCodeCli(); this.local = local;
    this.accounting = new AccountingReconciler(persistence, adapter, credentials, attempt => this.emit('attempt', attempt));
    this.zen = zen ?? { catalog: new ZenCatalog(), adapter: new Zen(), credentials: new ModelCredentials(directory, process.env.OPENCODE_API_KEY ?? '', 'zen') };
  }
  async initialize(discoverAccount = true) {
    await this.codex.adapter.recoverImages();
    this.configuration = validateConfiguration(await this.persistence.modelConfiguration() ?? defaultConfiguration());
    await this.persistence.recoverModelAttempts();
    const charge = await this.persistence.unreviewedModelCharge(zenChoice.id);
    if (charge) this.configuration.zenCharge = { attemptId: charge.id, cost: charge.usage.costDecimal ?? String(charge.usage.cost), observedAt: charge.endedAt ?? charge.startedAt };
    this.zenBlocked = Boolean(this.configuration.zenCharge);
    try { await this.credentials.load(); } catch { this.credentialError = 'The saved API key could not be opened. Reconnect OpenRouter.'; }
    try { await this.zen.credentials.load(); } catch { this.zenCredentialError = 'The saved Zen key could not be opened. Reconnect Zen.'; }
    if (discoverAccount && isCodexModel(this.configuration.selected)) await this.codex.refresh();
    this.accounting.start();
  }
  state(): ModelState {
    const connections = { local: Boolean(this.configuration.local), openrouter: this.credentials.configured(), zen: this.zen.credentials.configured(), opencodecli: this.zen.credentials.configured(), codex: this.codex.state().available };
    return { configuration: structuredClone(this.configuration), catalog: [...this.catalog.read(), this.zen.catalog.read(), cliCatalogEntry(), ...this.codex.read(), localMetadata(this.configuration.local)], local: structuredClone(this.localState), embeddingMetadata: this.catalog.readEmbedding(),
      configured: isLocalModel(this.configuration.selected) ? connections.local : isCodexModel(this.configuration.selected) ? Boolean(this.codex.read().find(model => model.id === this.configuration.selected)?.endpoints.length) : this.configuration.selected === zenChoice.id || this.configuration.selected === cliChoice.id ? connections.zen : connections.openrouter, connections, codex: this.codex.state(), zenPolicy: this.zen.catalog.policy(), liveVerified: [...this.verified] };
  }
  async refresh() { await Promise.allSettled([this.catalog.refresh(), this.zen.catalog.refresh(), this.codex.refresh(), this.refreshLocal()]); return this.state(); }
  async discoverLocal(raw: unknown) {
    const { baseUrl } = object(raw);
    if (typeof baseUrl !== 'string') throw new ModelError('invalid_configuration', 'Enter the local model server URL.');
    try { return { models: await this.local.discover(baseUrl, this.lifetime.signal) }; }
    catch (error) { if (error instanceof ModelError) throw error; throw new ModelError('local_unavailable', 'Start the local model server and check its URL.'); }
  }
  private async refreshLocal() {
    try { this.localState = { models: await this.local.discover(this.configuration.local?.baseUrl ?? 'http://127.0.0.1:1234/v1', this.lifetime.signal) }; }
    catch { this.localState = { models: [], error: 'Start the local model server on the Ada server PC, then refresh.' }; }
  }
  async contextWindow(model: string): Promise<number | undefined> {
    const route = this.configuration.routes.find(route => route.model === model);
    if (!route?.providers.length) return undefined;
    if (isLocalModel(model)) return this.configuration.local?.contextLength;
    if (isCodexModel(model)) return this.codex.contextWindow(model);
    if (isCliModel(model)) return 1048576;
    if (!this.state().catalog.find(entry => entry.id === model)?.endpoints.length) {
      try { if (model === zenChoice.id) await this.zen.catalog.refresh(); else await this.catalog.refresh(); } catch { return undefined; }
    }
    const metadata = this.state().catalog.find(entry => entry.id === model);
    const endpoints = metadata?.endpoints.filter(endpoint => route.providers.includes(endpoint.provider));
    if (!endpoints?.length || endpoints.length !== route.providers.length || endpoints.some(endpoint => !Number.isFinite(endpoint.contextLength) || endpoint.contextLength <= 0)) return undefined;
    return Math.min(...endpoints.map(endpoint => endpoint.contextLength));
  }
  configure(raw: unknown) { return this.changeConfiguration(() => this.configureNow(raw)); }
  previewConfigurationRestore(raw: unknown) {
    const saved = validateConfiguration(raw);
    const configuration = { ...saved, zenPolicy: this.configuration.zenPolicy, zenCharge: this.configuration.zenCharge };
    return { configuration, expected: createHash('sha256').update(JSON.stringify(this.configuration)).digest('hex') };
  }
  restoreConfiguration(raw: unknown, expected: string) {
    return this.changeConfiguration(async () => {
      const preview = this.previewConfigurationRestore(raw);
      if (preview.expected !== expected) throw new ModelError('configuration_changed', 'Model settings changed. Review the checkpoint again.');
      return this.configureNow(preview.configuration);
    });
  }
  private async configureNow(raw: unknown, reviewedCharge = false) {
    const configuration = validateConfiguration(raw);
    if (!reviewedCharge && JSON.stringify(configuration.zenCharge) !== JSON.stringify(this.configuration.zenCharge)) throw new ModelError('billing_review', 'Review the reported Zen charge before re-enabling this route.');
    for (const route of configuration.routes) {
      // Choosing an already enabled route works offline. Dispatch still checks fresh evidence.
      if (JSON.stringify(this.configuration.routes.find(prior => prior.model === route.model)) === JSON.stringify(route)) continue;
      const metadata = isLocalModel(route.model) ? localMetadata(configuration.local) : this.state().catalog.find(entry => entry.id === route.model);
      if (!metadata || metadata.error || route.providers.some(provider => !metadata.endpoints.some(endpoint => endpoint.provider === provider && (route.charging !== 'free' || isFree(endpoint))))) {
        throw new ModelError('metadata_unavailable', 'Refresh model information before changing its route.');
      }
    }
    if (configuration.zenPolicy !== this.configuration.zenPolicy && configuration.zenPolicy !== undefined) {
      await this.zen.catalog.admit(configuration.zenPolicy, { tools: false, images: false });
    }
    if (configuration.embedding && JSON.stringify(configuration.embedding) !== JSON.stringify(this.configuration.embedding)) {
      const prior = this.configuration.embedding;
      if (prior?.generation === configuration.embedding.generation && (prior.model !== configuration.embedding.model || prior.dimensions !== configuration.embedding.dimensions)) throw new ModelError('generation_conflict', 'A different embedding space requires a new generation.');
      await this.catalog.admitEmbedding(configuration.embedding);
    }
    await this.persistence.saveModelConfiguration(configuration);
    const policyChanged = this.configuration.zenPolicy !== configuration.zenPolicy;
    const localChanged = JSON.stringify(this.configuration.local) !== JSON.stringify(configuration.local);
    this.configuration = configuration;
    if (localChanged) { this.verified.delete(localChoice.id); this.localState = { models: [] }; for (const active of this.active.values()) if (isLocalModel(active.model)) active.controller.abort(); }
    if (policyChanged) for (const active of this.active.values()) if (active.model === zenChoice.id || active.model === cliChoice.id) active.controller.abort();
    this.emit('configuration'); return this.state();
  }
  reviewZenCharge() {
    return this.changeConfiguration(async () => {
      await this.zen.catalog.admit(this.configuration.zenPolicy, { tools: false, images: false });
      if (this.configuration.zenCharge) await this.persistence.reviewModelCharge(this.configuration.zenCharge.attemptId);
      const other = await this.persistence.unreviewedModelCharge(zenChoice.id);
      const state = await this.configureNow({ ...this.configuration, zenCharge: other ? { attemptId: other.id, cost: other.usage.costDecimal ?? String(other.usage.cost), observedAt: other.endedAt ?? other.startedAt } : undefined }, true);
      this.zenBlocked = Boolean(other); return state;
    });
  }
  async connect(key: unknown) { await this.credentials.set(key); this.credentialError = undefined; this.verified.clear(); this.emit('configuration'); return this.state(); }
  async connectZen(raw: unknown) {
    const input = object(raw);
    if (typeof input.policy !== 'string') throw new ModelError('data_policy', 'Review Zen’s data use before connecting.');
    await this.zen.catalog.admit(input.policy, { tools: false, images: false });
    await this.zen.credentials.set(input.key);
    await this.configure({ ...this.configuration, zenPolicy: input.policy });
    this.zenCredentialError = undefined; this.verified.delete(zenChoice.id); this.emit('configuration'); return this.state();
  }
  invoke(raw: unknown, signal?: AbortSignal) {
    return this.track(() => this.prepare(raw, AbortSignal.any([this.lifetime.signal, ...(signal ? [signal] : [])])));
  }
  private async prepare(raw: unknown, signal: AbortSignal) {
    if (this.storageFailed) throw new ModelError('storage_unavailable', 'Model attempt storage is unavailable. Restart Ada after checking local storage.');
    const input = parseModelRequest(raw);
    const { messages, tools } = input;
    const fingerprint = createHash('sha256').update(JSON.stringify({ model: input.model, messages, tools: tools ?? [], ...(input.sessionId ? { sessionId: input.sessionId } : {}), ...(input.toolChoice ? { toolChoice: input.toolChoice } : {}) })).digest('hex');
    const previous = await this.persistence.modelAttempt(input.id);
    if (previous) return (await this.persistence.beginModelAttempt(previous, fingerprint)).attempt;
    signal.throwIfAborted();
    const usingZen = input.model === zenChoice.id, usingCodex = isCodexModel(input.model), usingCli = isCliModel(input.model), usingLocal = isLocalModel(input.model);
    if (!usingLocal && messages.some(message => message.local)) throw new ModelError('continuation_mismatch', 'Rebuild context before changing model connectors.');
    if (usingZen && (this.zenBlocked || this.configuration.zenCharge)) throw new ModelError('billing_review', 'Zen is paused after a charge on its free route. Review billing in model settings.');
    const credentialError = usingLocal || usingCodex ? undefined : usingCli || usingZen ? this.zenCredentialError : this.credentialError;
    if (credentialError) throw new ModelError('credentials_unavailable', credentialError);
    const key = usingLocal || usingCodex ? '' : (usingCli || usingZen ? this.zen.credentials : this.credentials).get();
    const configuration = structuredClone(this.configuration);
    const route = configuration.routes.find(route => route.model === input.model);
    if (!route) throw new ModelError('model_disabled', 'Enable this model before using it.');
    const capabilities = { tools: Boolean(tools?.length), images: messages.some(message => Array.isArray(message.content) && message.content.some(part => part.type === 'image_url')) };
    if (usingLocal && (!configuration.local || capabilities.images && !configuration.local.images)) throw new ModelError('capability_unavailable', 'Configure an image-capable local model before sending images.');
    const evidence = usingZen || usingCli ? await this.zen.catalog.admit(configuration.zenPolicy, usingCli ? { tools: false, images: false } : capabilities) : undefined;
    const codexMetadata = usingCodex ? await this.codex.admit(input.model, capabilities) : undefined;
    const cliMetadata = usingCli ? cliCatalogEntry() : undefined;
    const provider = usingLocal || usingZen || usingCodex || usingCli ? {} : await this.catalog.admit(configuration, input.model, capabilities);
    signal.throwIfAborted();
    const metadata = (usingLocal ? localMetadata(configuration.local) : undefined) ?? codexMetadata ?? cliMetadata ?? evidence?.metadata ?? this.catalog.read().find(model => model.id === input.model)!;
    const { attempt, created } = await this.persistence.beginModelAttempt({ id: input.id, model: input.model, startedAt: new Date().toISOString(), status: 'running', text: '', usage: { ...unknownUsage(), ...(usingCodex ? { billing: 'subscription' as const } : {}) }, route: { configuration: route, metadata, ...(usingLocal ? { local: configuration.local } : {}), ...(evidence ? { policy: evidence.policy } : {}) } }, fingerprint);
    if (!created) return attempt;
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    const events = usingLocal ? this.local.chat(configuration.local!, { messages, tools, toolChoice: input.toolChoice }, combined) : usingCodex ? this.codex.adapter.chat({ model: codexModelName(input.model), effort: route.effort ?? 'medium', messages, tools, toolChoice: input.toolChoice }, combined) : usingCli ? this.cli.chat({ model: input.model, messages, tools }, key, combined) : usingZen ? this.zen.adapter.chat({ model: input.model, messages, tools, attemptId: input.id, sessionId: input.sessionId ?? input.id }, key, combined) : this.adapter.chat({ model: input.model, messages, tools, provider, toolChoice: input.toolChoice }, key, combined);
    const done = this.run(attempt, events, combined, usingZen)
      .catch(() => { this.storageFailed = true; })
      .finally(() => this.active.delete(attempt.id));
    this.active.set(attempt.id, { controller, done, model: input.model });
    return attempt;
  }
  private async run(attempt: ModelAttempt, events: AsyncGenerator<ModelStreamEvent>, signal: AbortSignal, usingZen: boolean) {
    try {
      signal.throwIfAborted();
      if (usingZen && attempt.route?.policy?.revision !== this.configuration.zenPolicy) throw new ModelError('data_policy', 'Zen data use changed before dispatch.');
      if (usingZen && (this.zenBlocked || this.configuration.zenCharge)) throw new ModelError('billing_review', 'Zen is paused after a charge on its free route.');
      if (JSON.stringify(attempt.route?.configuration) !== JSON.stringify(this.configuration.routes.find(route => route.model === attempt.model))) throw new ModelError('route_changed', 'The model route changed before dispatch.');
      for await (const event of events) {
        if (event.kind === 'identity') attempt.providerId = event.id;
        if (event.kind === 'text') attempt.text += event.text;
        if (event.kind === 'usage') {
          attempt.usage = mergeUsage(attempt.usage, event.usage);
          if (usingZen && event.usage.cost !== null && event.usage.cost > 0) {
            const charge = { attemptId: attempt.id, cost: event.usage.costDecimal ?? String(event.usage.cost), observedAt: new Date().toISOString() };
            // Block immediately, before persistence can yield or fail.
            this.zenBlocked = true;
            this.configuration = { ...this.configuration, zenCharge: charge };
            for (const [id, active] of this.active) if (id !== attempt.id && active.model === zenChoice.id) active.controller.abort();
            await this.changeConfiguration(async () => {
              const configuration = { ...this.configuration, zenCharge: charge };
              try { await this.persistence.saveModelConfiguration(configuration); }
              catch { this.storageFailed = true; throw new ModelError('storage_unavailable', 'Zen is paused. Its billing state could not be saved.'); }
              this.configuration = configuration;
              this.emit('configuration');
            });
            throw new ModelError('price_changed', 'Zen reported a charge on the free route. Further requests are paused.');
          }
        }
        if (event.kind === 'result') {
          attempt.status = event.status; attempt.continuation = event.continuation; attempt.tools = event.tools;
          attempt.finishReason = event.finishReason; attempt.nativeFinishReason = event.nativeFinishReason;
          attempt.accountingPending = supportsAccounting(attempt);
          if (event.status === 'complete' && attempt.text) this.verified.add(attempt.model);
        }
        await this.persistence.saveModelAttempt(attempt); this.emit('attempt', structuredClone(attempt));
      }
    } catch (error) {
      attempt.status = signal.aborted ? 'interrupted' : 'failed';
      attempt.error = signal.aborted ? 'Stopped. Any partial output and known usage are retained.' : error instanceof ModelError ? error.message : 'The model connection failed. Partial output and known usage are retained.';
      if (!signal.aborted && error instanceof ModelError) attempt.failure = { code: error.code, retryable: error.retryable, ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }) };
      else if (!signal.aborted) attempt.failure = { code: 'connection_lost', retryable: true };
      if (!signal.aborted && error instanceof ToolProposalError) attempt.failure!.toolFailure = error.toolFailure;
    } finally {
      attempt.endedAt = new Date().toISOString();
      attempt.accountingPending = supportsAccounting(attempt);
      await this.persistence.saveModelAttempt(attempt); this.emit('attempt', structuredClone(attempt));
      // Accounting runs separately so delayed provider reports do not hold up a task's next step.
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
    this.active.set(id, { controller, done, model: configuration.model });
    return running;
  }
  cancel(id: string) { this.active.get(id)?.controller.abort(); }
  async close() {
    this.lifetime.abort();
    await this.accounting.close();
    for (const task of this.active.values()) task.controller.abort();
    await Promise.allSettled([...this.preparing]);
    await Promise.allSettled([...this.active.values()].map(task => task.done));
  }
}
