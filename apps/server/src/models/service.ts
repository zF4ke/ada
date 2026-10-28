import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { zenChoice, cliChoice, isCliModel, isCodexModel, codexModelName, isLocalModel, localChoice, modelRouteProviders, type ModelAttempt, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { CodexRoute } from '../codex/route.ts';
import type { Persistence } from '../persistence.ts';
import { ModelCatalog, isFree } from './catalog.ts';
import { ModelCredentials } from './credentials.ts';
import { ModelError, ToolProposalError, object } from './json.ts';
import { OpenRouter, unknownUsage, mergeUsage } from './openrouter.ts';
import { OpenCodeCli, cliCatalogEntry } from './opencode-cli.ts';
import { parseModelRequest } from './request.ts';
import { cacheableConversationMessages } from '../conversation/transcript.ts';
import { Zen } from './zen.ts';
import { LocalModels, localMetadata } from './local.ts';
import { ZenCatalog } from './zen-catalog.ts';
import type { ModelStreamEvent } from './stream.ts';
import { AccountingReconciler } from './accounting.ts';
import { supportsAccounting } from './accounting-store.ts';
import type { ModelContextLimits } from './context-limits.ts';
import { admitFreeRouter } from './free-router.ts';
import { routeGeneration } from './generation-policy.ts';
import { AttemptProgress } from './attempt-progress.ts';
import { appendThinking } from './visible-thinking.ts';
import { resolveRetainedImages } from './retained-images.ts';
import { CodexPublicWeb, CodexPublicWebError, type ResearchWebRequest, type ResearchWebResult } from '../codex/public-web.ts';
export type ResearchWebBinding = { model: string; effort: import('../../../../packages/protocol/src/models.ts').CodexEffort; serviceTier: 'default'; fingerprint: string };

export { defaultConfiguration, validateConfiguration } from './configuration.ts';
import { defaultConfiguration, validateConfiguration, retainLocalModelSettings } from './configuration.ts';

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
  constructor(private readonly persistence: Persistence, private readonly directory: string, readonly catalog = new ModelCatalog(), private readonly adapter = new OpenRouter(), credentials = new ModelCredentials(directory), zen?: { catalog: ZenCatalog; adapter: Zen; credentials: ModelCredentials }, cli?: OpenCodeCli, local = new LocalModels(), private readonly publicWeb: Pick<CodexPublicWeb, 'run'> = new CodexPublicWeb(directory)) {
    super(); this.credentials = credentials; this.codex = new CodexRoute(directory); this.cli = cli ?? new OpenCodeCli(); this.local = local;
    this.accounting = new AccountingReconciler(persistence, adapter, credentials, attempt => this.emit('attempt', attempt));
    this.zen = zen ?? { catalog: new ZenCatalog(), adapter: new Zen(), credentials: new ModelCredentials(directory, process.env.OPENCODE_API_KEY ?? '', 'zen') };
  }
  async initialize(discoverAccount = true) {
    await this.codex.adapter.recoverImages();
    const saved = await this.persistence.modelConfiguration();
    this.configuration = retainLocalModelSettings(validateConfiguration(saved ?? defaultConfiguration()));
    if (saved && JSON.stringify(saved) !== JSON.stringify(this.configuration)) await this.persistence.saveModelConfiguration(this.configuration);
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
    return { configuration: structuredClone(this.configuration), catalog: [...this.catalog.read(), this.zen.catalog.read(), cliCatalogEntry(), ...this.codex.read(), localMetadata(this.configuration.local)], openRouterModels: this.catalog.inventory(), local: structuredClone(this.localState), embeddingMetadata: this.catalog.readEmbedding(),
      configured: isLocalModel(this.configuration.selected) ? connections.local : isCodexModel(this.configuration.selected) ? this.codex.configured(this.configuration.selected) : this.configuration.selected === zenChoice.id || this.configuration.selected === cliChoice.id ? connections.zen : connections.openrouter, connections, codex: this.codex.state(), zenPolicy: this.zen.catalog.policy(), liveVerified: [...this.verified] };
  }
  async refresh() { await Promise.allSettled([this.catalog.refresh(this.configuration.routes.map(route => route.model)), this.zen.catalog.refresh(), this.codex.refresh(), this.refreshLocal()]); return this.state(); }
  refreshEmbeddingMetadata() { return this.catalog.refreshEmbedding(); }
  async discoverLocal(raw: unknown) {
    const { baseUrl } = object(raw);
    if (typeof baseUrl !== 'string') throw new ModelError('invalid_configuration', 'Enter the local model server URL.');
    try { return await this.local.inspect(baseUrl, this.lifetime.signal); }
    catch (error) { if (error instanceof ModelError) throw error; throw new ModelError('local_unavailable', 'Start the local model server and check its URL.'); }
  }
  private async refreshLocal() {
    const baseUrl = this.configuration.local?.baseUrl ?? 'http://127.0.0.1:1234/v1';
    let state: ModelState['local'];
    try { state = await this.local.inspect(baseUrl, this.lifetime.signal); }
    catch { state = { models: [], baseUrl, error: 'Start the local model server on the Ada server PC, then refresh.' }; }
    if ((this.configuration.local?.baseUrl ?? 'http://127.0.0.1:1234/v1') === baseUrl) this.localState = state;
  }
  async contextWindow(model: string): Promise<number | undefined> {
    const route = this.configuration.routes.find(route => route.model === model);
    if (!route || !route.providers.length && route.providerSelection !== 'automatic') return undefined;
    if (isLocalModel(model)) return (await this.contextLimits(model)).contextLength;
    if (isCodexModel(model)) return this.codex.contextWindow(model);
    if (isCliModel(model)) return 1048576;
    if (!this.state().catalog.find(entry => entry.id === model)?.endpoints.length) {
      try { if (model === zenChoice.id) await this.zen.catalog.refresh(); else await this.catalog.refreshModel(model); } catch { return undefined; }
    }
    const metadata = this.state().catalog.find(entry => entry.id === model);
    const providers = modelRouteProviders(metadata, route);
    const matched = metadata?.endpoints.filter(endpoint => providers.includes(endpoint.provider)) ?? [];
    const endpoints = [...new Map(matched.map(endpoint => [endpoint.provider, endpoint])).values()];
    const endpointProviders = new Set(endpoints.map(endpoint => endpoint.provider));
    if (!endpoints?.length || endpointProviders.size !== providers.length || endpoints.some(endpoint => !Number.isFinite(endpoint.contextLength) || endpoint.contextLength <= 0)) return undefined;
    return Math.min(...endpoints.map(endpoint => endpoint.contextLength));
  }
  async contextLimits(model: string): Promise<ModelContextLimits> {
    if (isLocalModel(model)) {
      for (let refresh = 0; refresh < 2; refresh++) {
        const local = this.configuration.routes.some(route => route.model === model) ? this.configuration.local : undefined;
        if (!local) return {};
        const loaded = await this.local.contextLength(local.baseUrl, local.model, this.lifetime.signal);
        if (this.configuration.local === local && this.configuration.routes.some(route => route.model === model)) {
          return { contextLength: loaded ?? local.contextLength, maxOutputTokens: local.maxOutputTokens, outputReserveTokens: local.maxOutputTokens };
        }
      }
      const current = this.configuration.routes.some(route => route.model === model) ? this.configuration.local : undefined;
      return current ? { contextLength: current.contextLength, maxOutputTokens: current.maxOutputTokens, outputReserveTokens: current.maxOutputTokens } : {};
    }
    const contextLength = await this.contextWindow(model);
    const route = this.configuration.routes.find(route => route.model === model);
    const metadata = this.state().catalog.find(entry => entry.id === model);
    const providers = route ? modelRouteProviders(metadata, route) : [];
    const endpoints = metadata?.endpoints.filter(endpoint => providers.includes(endpoint.provider));
    const outputLimits = endpoints?.flatMap(endpoint => endpoint.maxOutputTokens ? [endpoint.maxOutputTokens] : []) ?? [];
    return { contextLength, ...(outputLimits.length ? { maxOutputTokens: Math.min(...outputLimits) } : {}) };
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
    const configuration = retainLocalModelSettings(validateConfiguration(raw), this.configuration);
    if (!reviewedCharge && JSON.stringify(configuration.zenCharge) !== JSON.stringify(this.configuration.zenCharge)) throw new ModelError('billing_review', 'Review the reported Zen charge before re-enabling this route.');
    for (const route of configuration.routes) {
      // Choosing an already enabled route works offline. Dispatch still checks fresh evidence.
      if (JSON.stringify(this.configuration.routes.find(prior => prior.model === route.model)) === JSON.stringify(route)) continue;
      const known = this.state().catalog.find(entry => entry.id === route.model);
      const metadata = isLocalModel(route.model) ? localMetadata(configuration.local) : known ?? await this.catalog.refreshModel(route.model);
      if (route.routing === 'free-models' && metadata && !metadata.error) admitFreeRouter(route, metadata, { tools: false, images: false });
      if (!metadata || metadata.error || route.providers.some(provider => !metadata.endpoints.some(endpoint => endpoint.provider === provider && (route.charging !== 'free' || isFree(endpoint))))) {
        throw new ModelError('metadata_unavailable', 'Refresh model information before changing its route.');
      }
      routeGeneration(undefined, metadata, route);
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
  researchWebAvailable(model: string) {
    return isCodexModel(model) && this.configuration.routes.some(route => route.model === model && route.charging === 'subscription' && route.providers.includes('codex'))
      && this.codex.state().available && this.codex.configured(model);
  }
  private researchWebBinding(model: string): ResearchWebBinding {
    const route = this.configuration.routes.find(route => route.model === model && route.charging === 'subscription' && route.providers.includes('codex'));
    if (!isCodexModel(model) || !route) throw new ModelError('codex_unavailable', 'Public web research requires this task\'s enabled Codex subscription route.');
    const { observedAt: _observed, ...catalog } = this.codex.publicationMetadata(model);
    return { model, effort: route.effort ?? 'medium', serviceTier: 'default', fingerprint: createHash('sha256').update(JSON.stringify({ route, catalog })).digest('hex') };
  }
  async prepareResearchWeb(model: string) {
    if (!this.researchWebAvailable(model)) throw new ModelError('codex_unavailable', 'The task\'s Codex route is unavailable for new research.');
    this.researchWebBinding(model);
    await this.codex.admit(model, { images: false });
    return this.researchWebBinding(model);
  }
  assertResearchWebRoute(binding: ResearchWebBinding) {
    if (this.storageFailed || JSON.stringify(this.researchWebBinding(binding.model)) !== JSON.stringify(binding)) throw new ModelError('configuration_changed', 'The task\'s research route changed. Reconsider before requesting another report.');
  }
  researchWeb(id: string, binding: ResearchWebBinding, request: ResearchWebRequest, signal: AbortSignal, authorize: () => Promise<void>): Promise<ResearchWebResult> {
    return this.track(async () => {
      if (!this.researchWebAvailable(binding.model)) throw new ModelError('codex_unavailable', 'The task\'s Codex route is unavailable for new research.');
      const check = () => { signal.throwIfAborted(); this.assertResearchWebRoute(binding); };
      check();
      const fingerprint = createHash('sha256').update(JSON.stringify({ kind: 'research_web', binding, request })).digest('hex');
      if (await this.persistence.modelAttempt(id)) throw new ModelError('research_attempt_exists', 'This research attempt already exists. Reconcile its recorded outcome instead of repeating it.');
      const { attempt, created } = await this.persistence.beginModelAttempt({ id, model: binding.model, startedAt: new Date().toISOString(), status: 'running', text: '', usage: { ...unknownUsage(), billing: 'subscription' },
        route: { configuration: structuredClone(this.configuration.routes.find(route => route.model === binding.model)!), metadata: structuredClone(this.codex.read().find(entry => entry.id === binding.model)!) } }, fingerprint);
      if (!created) throw new ModelError('research_attempt_exists', 'This research attempt is already reserved.');
      const controller = new AbortController(), combined = AbortSignal.any([signal, controller.signal, this.lifetime.signal]);
      const configurationChanged = () => { try { check(); } catch { controller.abort(); } };
      this.on('configuration', configurationChanged);
      const running = (async () => {
        try {
          await authorize(); check(); combined.throwIfAborted();
          if (!this.researchWebAvailable(binding.model)) throw new ModelError('codex_unavailable', 'The task\'s Codex route became unavailable before research dispatch.');
          const result = await this.publicWeb.run({ model: codexModelName(binding.model), effort: binding.effort, serviceTier: binding.serviceTier }, request, combined);
          attempt.usage = result.usage;
          await authorize(); combined.throwIfAborted(); check();
          attempt.status = 'complete';
          // The guarded operation observation owns report content. Accounting keeps no second answer copy.
          attempt.continuation = { kind: result.kind, binding: result.binding };
          return result;
        } catch (error) {
          if (error instanceof CodexPublicWebError) attempt.usage = error.usage;
          attempt.status = combined.aborted ? 'interrupted' : 'failed'; attempt.error = combined.aborted ? 'Public web research stopped.' : error instanceof ModelError ? error.message : 'Public web research did not complete.';
          if (error instanceof ModelError) attempt.failure = { code: error.code, retryable: error.retryable };
          throw error;
        } finally {
          this.off('configuration', configurationChanged);
          attempt.endedAt = new Date().toISOString(); await this.persistence.saveModelAttempt(attempt); this.emit('attempt', structuredClone(attempt));
        }
      })();
      const done = running.then(() => undefined, () => undefined).finally(() => this.active.delete(id)); this.active.set(id, { controller, done, model: binding.model });
      return running;
    });
  }
  private async prepare(raw: unknown, signal: AbortSignal) {
    if (this.storageFailed) throw new ModelError('storage_unavailable', 'Model attempt storage is unavailable. Restart Ada after checking local storage.');
    const input = parseModelRequest(raw);
    const { messages: canonicalMessages, tools } = input;
    const fingerprint = createHash('sha256').update(JSON.stringify({ model: input.model, messages: canonicalMessages, tools: tools ?? [], ...(input.sessionId ? { sessionId: input.sessionId } : {}), ...(input.toolChoice ? { toolChoice: input.toolChoice } : {}), ...(input.generation ? { generation: input.generation } : {}) })).digest('hex');
    const previous = await this.persistence.modelAttempt(input.id);
    if (previous) return (await this.persistence.beginModelAttempt(previous, fingerprint)).attempt;
    const messages = await resolveRetainedImages(cacheableConversationMessages(canonicalMessages), this.persistence, this.directory, signal);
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
    const generation = usingLocal || usingCodex || usingCli ? input.generation : routeGeneration(input.generation, metadata, route);
    const { attempt, created } = await this.persistence.beginModelAttempt({ id: input.id, model: input.model, startedAt: new Date().toISOString(), status: 'running', text: '', usage: { ...unknownUsage(), ...(usingCodex ? { billing: 'subscription' as const } : {}) }, route: { configuration: route, metadata, ...(usingLocal ? { local: configuration.local } : {}), ...(evidence ? { policy: evidence.policy } : {}) } }, fingerprint);
    if (!created) return attempt;
    attempt.progress = { phase: 'waiting', updatedAt: attempt.startedAt };
    const controller = new AbortController();
    const combined = AbortSignal.any([signal, controller.signal]);
    const events = usingLocal ? this.local.chat(configuration.local!, { messages, tools, toolChoice: input.toolChoice, generation: input.generation }, combined) : usingCodex ? this.codex.adapter.chat({ model: codexModelName(input.model), effort: route.effort ?? 'medium', sessionId: input.sessionId, messages, tools, toolChoice: input.toolChoice }, combined) : usingCli ? this.cli.chat({ model: input.model, messages, tools }, key, combined) : usingZen ? this.zen.adapter.chat({ model: input.model, messages, tools, attemptId: input.id, sessionId: input.sessionId ?? input.id, generation }, key, combined) : this.adapter.chat({ model: input.model, messages, tools, provider, toolChoice: input.toolChoice, generation, sessionId: input.sessionId }, key, combined);
    const done = this.run(attempt, events, combined, usingZen)
      .catch(() => { this.storageFailed = true; })
      .finally(() => this.active.delete(attempt.id));
    this.active.set(attempt.id, { controller, done, model: input.model });
    return attempt;
  }
  private async run(attempt: ModelAttempt, events: AsyncGenerator<ModelStreamEvent>, signal: AbortSignal, usingZen: boolean) {
    const progress = new AttemptProgress(attempt);
    try {
      signal.throwIfAborted();
      if (usingZen && attempt.route?.policy?.revision !== this.configuration.zenPolicy) throw new ModelError('data_policy', 'Zen data use changed before dispatch.');
      if (usingZen && (this.zenBlocked || this.configuration.zenCharge)) throw new ModelError('billing_review', 'Zen is paused after a charge on its free route.');
      if (JSON.stringify(attempt.route?.configuration) !== JSON.stringify(this.configuration.routes.find(route => route.model === attempt.model))) throw new ModelError('route_changed', 'The model route changed before dispatch.');
      for await (const event of events) {
        if (event.kind === 'identity') attempt.providerId = event.id;
        if (event.kind === 'text') attempt.text += event.text;
        if (event.kind === 'thinking') attempt.thinking = appendThinking(attempt.thinking, { text: event.text, kind: event.thinkingKind, ...(event.truncated ? { truncated: true } : {}) });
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
          if (event.servedModel) attempt.servedModel = event.servedModel;
          attempt.finishReason = event.finishReason; attempt.nativeFinishReason = event.nativeFinishReason;
          attempt.accountingPending = supportsAccounting(attempt);
          if (event.status === 'complete' && attempt.text) this.verified.add(attempt.model);
        }
        if (progress.observe(event)) { await this.persistence.saveModelAttempt(attempt); this.emit('attempt', structuredClone(attempt)); }
      }
    } catch (error) {
      attempt.status = signal.aborted ? 'interrupted' : 'failed';
      attempt.error = signal.aborted ? 'Stopped. Any partial output and known usage are retained.' : error instanceof ModelError ? error.message : 'The model connection failed. Partial output and known usage are retained.';
      if (!signal.aborted && error instanceof ModelError) attempt.failure = { code: error.code, retryable: error.retryable, ...(error.retryAfterMs === undefined ? {} : { retryAfterMs: error.retryAfterMs }) };
      else if (!signal.aborted) attempt.failure = { code: 'connection_lost', retryable: true };
      if (!signal.aborted && error instanceof ToolProposalError) {
        attempt.failure!.toolFailure = error.toolFailure;
        if (error.rejectedContinuation) attempt.continuation = error.rejectedContinuation;
      }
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
      } catch (error) {
        attempt.status = combined.aborted ? 'interrupted' : 'failed';
        attempt.error = combined.aborted ? 'Embedding was cancelled.' : 'The embedding request failed.';
        if (error instanceof ModelError) attempt.failure = { code: error.code, retryable: error.retryable, ...(error.retryAfterMs !== undefined ? { retryAfterMs: error.retryAfterMs } : {}) };
        throw error;
      }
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
  releaseSession(sessionId: string) { return this.codex.adapter.release(sessionId); }
  async settle(id: string) { await this.active.get(id)?.done; }
  async close() {
    this.lifetime.abort();
    await this.accounting.close();
    for (const task of this.active.values()) task.controller.abort();
    await Promise.allSettled([...this.preparing]);
    await Promise.allSettled([...this.active.values()].map(task => task.done));
    await this.codex.adapter.close();
  }
}
