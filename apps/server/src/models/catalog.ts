import { modelChoices, freeRouterChoice, embeddingCandidate, type ModelMetadata, type ModelEndpoint, type Price, type ModelConfiguration } from '../../../../packages/protocol/src/models.ts';
import { ModelError, number, object, strings } from './json.ts';
import { freeRouterMetadata, admitFreeRouter } from './free-router.ts';
import { isOpenRouterModel, freeOpenRouterChoices, type OpenRouterModel } from '../../../../packages/protocol/src/models.ts';

const api = 'https://openrouter.ai/api/v1';
export const metadataLifetime = 15 * 60_000;
/** Display prices and scores change rarely. Admission verifies prices separately before each paid request. */
export const catalogLifetime = 6 * 60 * 60_000;
const modelUnavailable = 'This model is currently unavailable on OpenRouter. Select another model in Settings.';
const routeUnavailable = 'No provider is currently serving this model on OpenRouter. Select another model in Settings.';
export function parsePrice(value: unknown): Price {
  const raw = object(value);
  const discount = raw.discount === undefined ? 0 : number(raw.discount);
  const adjusted = (value: unknown) => { const amount = number(value); return amount === null || discount === null || discount > 1 ? null : amount * (1 - discount); };
  const baseFree = number(raw.prompt) === 0 && number(raw.completion) === 0 && Object.entries(raw).filter(([key]) => key !== 'discount').every(([, value]) => number(value) === 0);
  return { input: adjusted(raw.prompt), output: adjusted(raw.completion), baseFree, other: Object.fromEntries(
    Object.entries(raw).filter(([key]) => !['prompt', 'completion', 'discount'].includes(key)).map(([key, value]) => [key, adjusted(value)])) };
}
export function isFree(endpoint: ModelEndpoint) {
  return endpoint.price.baseFree && endpoint.price.input === 0 && endpoint.price.output === 0 && Object.values(endpoint.price.other).every(value => value === 0);
}
export function parseMetadata(id: string, catalog: unknown, endpointData: unknown, now = new Date().toISOString()): ModelMetadata {
  const model = object(catalog), detail = object(endpointData), architecture = object(model.architecture);
  const reasoning = model.reasoning && typeof model.reasoning === 'object' ? object(model.reasoning) : undefined;
  const endpoints = (Array.isArray(detail.endpoints) ? detail.endpoints : []).filter(value => Number(object(value).status ?? 0) >= 0).map(value => {
    const endpoint = object(value);
    if (typeof endpoint.tag !== 'string' || !endpoint.tag) throw new ModelError('metadata_invalid', 'Provider identity is missing.');
    return { provider: endpoint.tag, name: String(endpoint.name ?? endpoint.tag), price: parsePrice(endpoint.pricing),
      parameters: strings(endpoint.supported_parameters), contextLength: number(endpoint.context_length) ?? 0,
      ...(Number.isSafeInteger(endpoint.max_completion_tokens) && Number(endpoint.max_completion_tokens) > 0 ? { maxOutputTokens: Number(endpoint.max_completion_tokens) } : {}) };
  });
  // Missing benchmark version/reasoning stays unknown; it is not inferred from a related model.
  const benchmarks = model.benchmarks ? object(model.benchmarks) : {};
  const aa = benchmarks.artificial_analysis ? object(benchmarks.artificial_analysis) : {};
  const score = number(aa.intelligence_index);
  return { id, name: String(model.name ?? id), observedAt: now, modalities: strings(architecture.input_modalities), endpoints,
    ...(reasoning && (reasoning.supported_efforts === null || Array.isArray(reasoning.supported_efforts)) ? { reasoning: { supportedEfforts: reasoning.supported_efforts === null ? null : strings(reasoning.supported_efforts),
      ...(typeof reasoning.mandatory === 'boolean' ? { mandatory: reasoning.mandatory } : {}) } } : {}),
    intelligence: score === null ? null : { value: score, benchmark: 'Artificial Analysis Intelligence Index via OpenRouter',
      version: typeof aa.version === 'string' ? aa.version : null, reasoning: typeof aa.reasoning === 'string' ? aa.reasoning : null,
      modelRevision: String(model.canonical_slug ?? id), source: `${api}/models`, observedAt: now } };
}
export class ModelCatalog {
  private entries: ModelMetadata[] = [];
  private available: OpenRouterModel[] = [];
  private enabled: string[] = [];
  private embeddingEntry: ModelMetadata | null = null;
  private refreshing?: Promise<ModelMetadata[]>;
  private refreshingEmbedding?: Promise<ModelMetadata>;
  private admissions = new Map<string, Promise<ModelMetadata>>();
  private loadedAt = 0;
  constructor(private readonly transport: typeof fetch = fetch) {}
  read() { return structuredClone(this.entries); }
  inventory() { return structuredClone(this.available); }
  readEmbedding() { return structuredClone(this.embeddingEntry); }
  refreshEmbedding(): Promise<ModelMetadata> {
    return this.refreshingEmbedding ??= this.loadEmbedding().then(() => this.readEmbedding()!).finally(() => { this.refreshingEmbedding = undefined; });
  }
  refreshModel(model: string): Promise<ModelMetadata> { return this.refreshAdmission(model); }
  refresh(enabled: string[] = [], force = true): Promise<ModelMetadata[]> {
    const added = enabled.filter(isOpenRouterModel).some(id => !this.enabled.includes(id));
    this.enabled = enabled.filter(isOpenRouterModel);
    if (this.refreshing) return this.refreshing;
    if (!force && !added && this.loadedAt && Date.now() - this.loadedAt < catalogLifetime) return Promise.resolve(this.read());
    this.refreshing = Promise.all([this.load(), this.refreshEmbedding()]).then(([models]) => models).catch(error => {
      this.entries = this.choices().map(choice => ({ ...(this.entries.find(entry => entry.id === choice.id) ?? { id: choice.id, name: choice.name, observedAt: '', modalities: [], endpoints: [], intelligence: null }), errorCode: undefined, error: 'Metadata unavailable' }));
      throw error;
    }).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }
  private async get(path: string) {
    const response = await this.transport(`${api}${path}`, { signal: AbortSignal.timeout(15_000), redirect: 'error' });
    if (!response.ok) throw new ModelError('metadata_unavailable', 'Could not refresh model information.');
    return object(await response.json()).data;
  }
  private async load() {
    const data = await this.get('/models');
    if (!Array.isArray(data)) throw new ModelError('metadata_invalid', 'Invalid model catalog.');
    this.available = data.flatMap(value => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
      const raw = object(value), id = raw.id;
      if (typeof id !== 'string' || !isOpenRouterModel(id)) return [];
      const price = parsePrice(raw.pricing ?? {});
      return [{ id, name: String(raw.name ?? id), free: price.baseFree, modalities: strings(object(raw.architecture ?? {}).input_modalities), price, tools: strings(raw.supported_parameters).includes('tools') }];
    });
    this.entries = await Promise.all(this.choices().map(choice => this.loadChoice(choice, data)));
    this.loadedAt = Date.now();
    return this.read();
  }
  private choices() {
    const choices: { id: string; name: string }[] = [...modelChoices];
    for (const id of this.enabled) if (!choices.some(choice => choice.id === id)) choices.push({ id, name: this.available.find(model => model.id === id)?.name ?? id });
    // Free models that accept tool calls are offered in the picker, so their details load with the rest.
    for (const model of freeOpenRouterChoices(this.available)) if (!choices.some(choice => choice.id === model.id)) choices.push({ id: model.id, name: model.name });
    return choices;
  }
  private async loadChoice(choice: { id: string; name: string }, data: unknown[]): Promise<ModelMetadata> {
    try {
      const raw = data.find(value => object(value).id === choice.id);
      if (!raw) return { id: choice.id, name: choice.name, observedAt: new Date().toISOString(), modalities: [], endpoints: [], intelligence: null,
        errorCode: 'model_unavailable' as const, error: modelUnavailable };
      if (choice.id === freeRouterChoice.id) return freeRouterMetadata(object(raw), parsePrice(object(raw).pricing));
      const detail = object(await this.get(`/models/${choice.id.split('/').map(encodeURIComponent).join('/')}/endpoints`));
      if (!Array.isArray(detail.endpoints)) throw new ModelError('metadata_invalid', 'Invalid model provider information.');
      const metadata = parseMetadata(choice.id, raw, detail);
      return metadata.endpoints.length ? metadata : { ...metadata, errorCode: 'route_unavailable' as const, error: routeUnavailable };
    } catch {
      const prior = this.entries.find(entry => entry.id === choice.id);
      return { ...(prior ?? { id: choice.id, name: choice.name, observedAt: '', modalities: [], endpoints: [], intelligence: null }), errorCode: undefined, error: 'Metadata unavailable' };
    }
  }
  /** Verify only the admitted model. Unrelated endpoints and embeddings do not delay inference. */
  private refreshAdmission(model: string): Promise<ModelMetadata> {
    const current = this.admissions.get(model);
    if (current) return current;
    const pending = (async () => {
      if (!isOpenRouterModel(model)) throw new ModelError('model_disabled', 'Choose an OpenRouter model.');
      const choice = this.choices().find(choice => choice.id === model) ?? { id: model, name: model };
      let metadata: ModelMetadata;
      try {
        const data = await this.get('/models');
        if (!Array.isArray(data)) throw new ModelError('metadata_invalid', 'Invalid model catalog.');
        metadata = await this.loadChoice(choice, data);
      } catch {
        metadata = { ...(this.entries.find(entry => entry.id === model) ?? { id: model, name: choice.name, observedAt: '', modalities: [], endpoints: [], intelligence: null }),
          errorCode: undefined, error: 'Metadata unavailable' };
      }
      const index = this.entries.findIndex(entry => entry.id === model);
      if (index < 0) this.entries.push(metadata);
      else this.entries[index] = metadata;
      return structuredClone(metadata);
    })().finally(() => { this.admissions.delete(model); });
    this.admissions.set(model, pending);
    return pending;
  }
  private async loadEmbedding() {
    try {
      const data = await this.get('/embeddings/models');
      const model = Array.isArray(data) ? data.find(value => object(value).id === embeddingCandidate) : undefined;
      if (!model) throw new Error('Missing embedding model.');
      this.embeddingEntry = parseMetadata(embeddingCandidate, model, await this.get(`/models/${embeddingCandidate}/endpoints`));
    } catch {
      this.embeddingEntry = { ...(this.embeddingEntry ?? { id: embeddingCandidate, name: 'Text embedding 3 small', observedAt: '', modalities: [], endpoints: [], intelligence: null }), error: 'Metadata unavailable' };
    }
  }
  async admit(configuration: ModelConfiguration, model: string, capabilities: { tools: boolean; images: boolean }) {
    const route = configuration.routes.find(route => route.model === model);
    if (!route || !route.providers.length && route.routing !== 'free-models' && route.providerSelection !== 'automatic') throw new ModelError('model_disabled', 'Enable this model before using it.');
    // Refresh before admission; a failed refresh never authorizes from old zero prices.
    const metadata = await this.refreshAdmission(model);
    if (metadata?.errorCode) throw new ModelError(metadata.errorCode, metadata.error!);
    if (!metadata || metadata.error || Date.now() - Date.parse(metadata.observedAt) > metadataLifetime) throw new ModelError('metadata_unavailable', 'Current route pricing could not be verified.');
    if (route.routing === 'free-models') return admitFreeRouter(route, metadata, capabilities);
    if (capabilities.images && !metadata.modalities.includes('image')) throw new ModelError('capability_unavailable', 'This model does not support images.');
    const enabled = route.providerSelection === 'automatic' ? metadata.endpoints : route.providers.flatMap(provider => metadata.endpoints.filter(endpoint => endpoint.provider === provider));
    const capable = enabled.filter(endpoint => !capabilities.tools || endpoint.parameters.includes('tools'));
    if (!capable.length) {
      throw new ModelError('route_unavailable', 'The configured provider route does not support this request.');
    }
    const endpoints = capable.filter(endpoint => route.charging === 'free' ? isFree(endpoint) : endpoint.price.input !== null && endpoint.price.output !== null);
    if (!endpoints.length) throw route.charging === 'free'
      ? new ModelError('price_changed', 'This route is no longer verified free. Your work is retained.')
      : new ModelError('metadata_unavailable', 'Current route pricing could not be verified.');
    const providers = [...new Set(endpoints.map(endpoint => endpoint.provider))];
    return { ...(route.providerSelection === 'automatic' ? { allow_fallbacks: true } : { only: providers, order: providers, allow_fallbacks: providers.length > 1 }), require_parameters: true,
      ...(route.charging === 'free' ? { max_price: { prompt: '0', completion: '0', request: '0', image: '0', audio: '0' } } : {}) };
  }
  async admitEmbedding(configuration: NonNullable<ModelConfiguration['embedding']>) {
    const data = await this.get('/embeddings/models');
    if (configuration.model !== embeddingCandidate || !Array.isArray(data) || !data.some(value => object(value).id === configuration.model)) {
      throw new ModelError('embedding_unavailable', 'The configured embedding model is unavailable.');
    }
    const detail = object(await this.get(`/models/${configuration.model}/endpoints`));
    const endpoints = Array.isArray(detail.endpoints) ? detail.endpoints.map(object) : [];
    const providers = configuration.providers.filter(provider => endpoints.some(endpoint => endpoint.tag === provider && Number(endpoint.status ?? 0) >= 0 && number(object(endpoint.pricing).prompt) !== null));
    if (!providers.length) {
      throw new ModelError('embedding_unavailable', 'The configured embedding provider or pricing is unavailable.');
    }
    return { only: providers, order: providers, allow_fallbacks: providers.length > 1, require_parameters: true };
  }
}
