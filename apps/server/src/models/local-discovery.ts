import type { LocalModelDiscovery, LocalModelInfo } from '../../../../packages/protocol/src/models.ts';
import { localModelLimits } from '../../../../packages/protocol/src/local-model-settings.ts';
import { ModelError } from './json.ts';

export const localDiscoveryPolicy = { requestTimeoutMs: 1500, contextCacheTtlMs: 5000, maximumResponseBytes: 2_000_000, maximumCachedEndpoints: 8 } as const;
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const label = (value: unknown): string | undefined => typeof value === 'string' && value.trim() && value.length <= localModelLimits.maxModelIdCharacters && !/[\x00-\x1f\x7f]/.test(value) ? value : undefined;
const tokens = (value: unknown): number | undefined => typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
const invalid = () => new ModelError('local_unavailable', 'The local server returned an invalid model list.');

export function normalizeLocalEndpoint(baseUrl: unknown): string {
  let url: URL;
  try { url = new URL(String(baseUrl)); } catch { throw new ModelError('invalid_configuration', 'Enter the local server URL ending in /v1.'); }
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password || url.search || url.hash || !/^\/v1\/?$/.test(url.pathname)) {
    throw new ModelError('invalid_configuration', 'Use http://127.0.0.1:<port>/v1 or http://[::1]:<port>/v1 on the Ada server PC.');
  }
  return url.href.replace(/\/$/, '');
}

/** Capacity belongs to the weights; a loaded window belongs to one exact instance. */
export function parseLmStudioModels(value: unknown): LocalModelDiscovery {
  const rows = record(value).models;
  if (!Array.isArray(rows)) throw invalid();
  const entries = new Map<string, LocalModelInfo>();
  const add = (info: LocalModelInfo) => {
    const existing = entries.get(info.id);
    entries.set(info.id, existing ? { ...existing, loaded: existing.loaded || info.loaded, contextLength: undefined } : info);
  };
  for (const raw of rows) {
    const model = record(raw);
    if (model.type === 'embedding') continue;
    const id = label(model.key);
    if (model.type !== 'llm' || !id || !Array.isArray(model.loaded_instances)) throw invalid();
    const capabilities = record(model.capabilities), quantization = record(model.quantization);
    const metadata = { ...(label(model.display_name) ? { name: label(model.display_name) } : {}),
      ...(tokens(model.max_context_length) ? { maximumContextLength: tokens(model.max_context_length) } : {}),
      ...(typeof capabilities.vision === 'boolean' ? { images: capabilities.vision } : {}),
      ...(typeof capabilities.trained_for_tool_use === 'boolean' ? { tools: capabilities.trained_for_tool_use } : {}),
      ...(label(quantization.name) ? { quantization: label(quantization.name) } : {}) };
    const instances = model.loaded_instances.map(raw => {
      const instance = record(raw), instanceId = label(instance.id);
      if (!instanceId) throw invalid();
      return { id: instanceId, contextLength: tokens(record(instance.config).context_length) };
    });
    if (new Set(instances.map(instance => instance.id)).size !== instances.length) throw invalid();
    const exact = instances.find(instance => instance.id === id);
    const contextLength = exact?.contextLength ?? (instances.length === 1 ? instances[0]!.contextLength : undefined);
    add({ id, ...metadata, loaded: instances.length > 0, ...(contextLength ? { contextLength } : {}) });
    for (const instance of instances) if (instance.id !== id) add({ ...metadata, ...instance, loaded: true });
  }
  return { models: [...entries.keys()], details: [...entries.values()] };
}

function parseCompatibleModels(value: unknown): LocalModelDiscovery {
  const data = record(value).data;
  if (!Array.isArray(data)) throw invalid();
  const models = data.filter(raw => record(raw).type !== 'embedding').map(raw => label(record(raw).id)).filter((id): id is string => Boolean(id));
  return { models: [...new Set(models)] };
}

async function readJson(response: Response, signal: AbortSignal): Promise<unknown> {
  if (!response.body) throw invalid();
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > localDiscoveryPolicy.maximumResponseBytes) throw invalid();
      chunks.push(chunk.value);
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw invalid(); }
  } finally { signal.removeEventListener('abort', cancel); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

/** Reads inventory only. It never loads or unloads a model. */
export class LocalDiscovery {
  private readonly cache = new Map<string, { expiresAt: number; discovery: Promise<LocalModelDiscovery | undefined> }>();
  private readonly revisions = new Map<string, number>();
  private revision = 0;
  constructor(private readonly transport: typeof fetch) {}
  private cacheDiscovery(baseUrl: string, discovery: Promise<LocalModelDiscovery | undefined>) {
    const entry = { expiresAt: Date.now() + localDiscoveryPolicy.contextCacheTtlMs, discovery };
    this.cache.set(baseUrl, entry);
    while (this.cache.size > localDiscoveryPolicy.maximumCachedEndpoints) this.cache.delete(this.cache.keys().next().value!);
    return entry;
  }
  private async get(url: string, signal?: AbortSignal) {
    const bounded = AbortSignal.any([AbortSignal.timeout(localDiscoveryPolicy.requestTimeoutMs), ...(signal ? [signal] : [])]);
    const response = await this.transport(url, { redirect: 'error', signal: bounded });
    if (!response.ok) { await response.body?.cancel(); throw new ModelError('local_unavailable', `The local server returned HTTP ${response.status}.`); }
    return readJson(response, bounded);
  }
  async inspect(baseUrl: string, signal?: AbortSignal): Promise<LocalModelDiscovery> {
    baseUrl = normalizeLocalEndpoint(baseUrl);
    const revision = ++this.revision;
    this.revisions.set(baseUrl, revision);
    while (this.revisions.size > localDiscoveryPolicy.maximumCachedEndpoints) this.revisions.delete(this.revisions.keys().next().value!);
    let discovery: LocalModelDiscovery;
    try { discovery = parseLmStudioModels(await this.get(`${new URL(baseUrl).origin}/api/v1/models`, signal)); }
    catch {
      signal?.throwIfAborted();
      discovery = parseCompatibleModels(await this.get(`${baseUrl}/models`, signal));
    }
    discovery = { ...discovery, baseUrl };
    if (this.revisions.get(baseUrl) === revision) this.cacheDiscovery(baseUrl, Promise.resolve(discovery));
    return discovery;
  }
  async contextLength(baseUrl: string, model: string, signal?: AbortSignal): Promise<number | undefined> {
    baseUrl = normalizeLocalEndpoint(baseUrl);
    let entry = this.cache.get(baseUrl);
    if (!entry || entry.expiresAt <= Date.now()) {
      const discovery = this.inspect(baseUrl, signal).catch(() => undefined);
      entry = this.cacheDiscovery(baseUrl, discovery);
    }
    const discovery = await entry.discovery;
    signal?.throwIfAborted();
    return discovery?.details?.find(info => info.id === model && info.loaded)?.contextLength;
  }
  invalidate(baseUrl: string) {
    baseUrl = normalizeLocalEndpoint(baseUrl);
    this.cache.delete(baseUrl);
    this.revisions.set(baseUrl, ++this.revision);
  }
  async requireLoaded(baseUrl: string, model: string, signal: AbortSignal): Promise<string> {
    baseUrl = normalizeLocalEndpoint(baseUrl);
    signal.throwIfAborted();
    let value: unknown;
    try {
      value = await this.get(`${new URL(baseUrl).origin}/api/v1/models`, signal);
      parseLmStudioModels(value);
    } catch {
      signal.throwIfAborted();
      throw new ModelError('local_loading_forbidden', 'Ada cannot verify a loaded local model. Manually load it in LM Studio before retrying.');
    }
    signal.throwIfAborted();
    const candidates: string[] = [];
    for (const raw of record(value).models as unknown[]) {
      const entry = record(raw);
      if (entry.type !== 'llm') continue;
      const instances = (entry.loaded_instances as unknown[]).map(raw => String(record(raw).id));
      const exact = instances.filter(id => id === model);
      if (exact.length) candidates.push(...exact);
      else if (entry.key === model && instances.length === 1) candidates.push(instances[0]!);
    }
    if (candidates.length !== 1) throw new ModelError('local_loading_forbidden', 'Manually load the selected model in LM Studio and select its exact loaded instance. Ada will not load it.');
    return candidates[0]!;
  }
}
