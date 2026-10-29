import type { LocalGenerationProfile } from './local-generation.ts';

export const freeRouterChoice = { id: 'openrouter/free', name: 'Free models', free: true } as const;
export const modelChoices = [
  freeRouterChoice,
  { id: 'z-ai/glm-5.3-flash', name: 'GLM 5.3 Flash', free: false },
  { id: 'deepseek/deepseek-v4-flash-0731', name: 'DeepSeek V4 Flash 0731', free: false },
  { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', free: false },
  { id: 'inclusionai/ling-3.0-flash-vl', name: 'Ling 3.0 Flash VL', free: false },
  { id: 'xiaomi/mimo-v2.6-pro', name: 'MiMo V2.6 Pro', free: false },
  { id: 'xiaomi/mimo-v2.6-flash', name: 'MiMo V2.6 Flash', free: false },
  { id: 'meta/muse-spark-1.3-contributor', name: 'Muse Spark 1.3 Contributor', free: false },
  { id: 'anthropic/claude-haiku-5.5', name: 'Claude Haiku 5.5', free: false },
] as const;
export function defaultFreeRoute(): ModelRoute {
  return { model: freeRouterChoice.id, providers: [], charging: 'free', routing: 'free-models' };
}
export const zenChoice = { id: 'muse-spark-1.3-contributor-free', name: 'Muse Spark 1.3', free: true } as const;
export const cliChoice = { id: 'opencode/muse-spark-1.3-contributor-free', name: 'Muse Spark 1.3 via CLI', free: true } as const;
export function isCliModel(model: string) { return model === cliChoice.id; }
export const codexChoice = { id: 'codex/gpt-6-astra', name: 'GPT-6-Astra', free: false } as const;
export const codexSolChoice = { id: 'codex/gpt-6.1-sol', name: 'GPT-6.1-Sol', free: false } as const;
/** Shown until Codex reports the account's own models. The account list replaces it after discovery. */
export const codexChoices = [codexChoice, codexSolChoice,
  { id: 'codex/gpt-6-luna', name: 'GPT-6-Luna', free: false },
] as const;
/** Any model the signed-in Codex account lists. Plans offer different models. */
export function isCodexModel(model: string) { return /^codex\/[a-z0-9][a-z0-9._-]{0,99}$/i.test(model); }
export const codexEfforts = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const;
export type CodexEffort = typeof codexEfforts[number];
/** Prefer the levels Codex reports for the model. */
export function codexEffortsFor(model: string, metadata?: Pick<ModelMetadata, 'reasoning'>): readonly CodexEffort[] {
  const reported = metadata?.reasoning?.supportedEfforts;
  if (reported?.length) return codexEfforts.filter(effort => reported.includes(effort));
  return model === 'codex/gpt-6-luna' ? codexEfforts.slice(0, 5) : codexEfforts;
}
/** Codex web search is on unless the owner turned it off for this route. */
export function codexWebSearch(route: Pick<ModelRoute, 'model' | 'nativeWeb'> | undefined) { return Boolean(route && isCodexModel(route.model) && route.nativeWeb !== false); }
/** Account models from discovery, or the defaults before Codex has answered. */
export function codexModelChoices(catalog?: ModelMetadata[]) {
  const listed = (catalog ?? []).filter(entry => isCodexModel(entry.id) && entry.endpoints.length).map(entry => ({ id: entry.id, name: entry.name, free: false }));
  return listed.length ? listed : [...codexChoices];
}
export function codexModelName(model: string) {
  if (!isCodexModel(model)) throw new Error('Unknown Codex model choice.');
  return model.slice('codex/'.length);
}
export const localChoice = { id: 'local/model', name: 'Local model', free: true } as const;
export function isLocalModel(model: string) { return model === localChoice.id; }
/** Picker order: free routing, then subscriptions, then paid API models. */
export const allModelChoices = [freeRouterChoice, ...codexChoices, ...modelChoices.slice(1), cliChoice, localChoice] as const;
export type OpenRouterModel = { id: string; name: string; free: boolean; modalities: string[]; price: Price; tools?: boolean };
/** Reserve local and subscription identities for their own adapters. */
export function isOpenRouterModel(id: string) {
  return id.length <= 200 && /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._:-]*$/i.test(id) && !/^(?:local|codex|opencode)\//i.test(id);
}
/** Every free OpenRouter model that accepts tool calls. Ada's tasks need tools, so the others are left out. */
export function freeOpenRouterChoices(models?: OpenRouterModel[]) {
  return (models ?? []).filter(model => model.free && model.tools && model.id !== freeRouterChoice.id && isOpenRouterModel(model.id))
    .sort((a, b) => a.name.localeCompare(b.name)).map(model => ({ id: model.id, name: model.name.replace(/\s*\(free\)\s*$/i, ''), free: true }));
}
export function configuredModelChoices(state?: Pick<ModelState, 'configuration' | 'catalog'> & Partial<Pick<ModelState, 'openRouterModels'>>) {
  const choices: { id: string; name: string; free: boolean }[] = [freeRouterChoice, ...codexModelChoices(state?.catalog), ...freeOpenRouterChoices(state?.openRouterModels), ...modelChoices.slice(1), localChoice];
  for (const route of state?.configuration.routes ?? []) if (!choices.some(choice => choice.id === route.model)) {
    // An enabled Codex model the account no longer lists, or the retired CLI route, stays out of the picker unless it is still selected.
    if ((isCodexModel(route.model) || isCliModel(route.model)) && route.model !== state?.configuration.selected) continue;
    choices.push({ id: route.model, name: state?.catalog.find(model => model.id === route.model)?.name ?? route.model, free: route.charging === 'free' });
  }
  return choices;
}
export type LocalModelConfiguration = { baseUrl: string; model: string; contextLength: number; maxOutputTokens: number; images: boolean; generationProfile?: LocalGenerationProfile };
export type LocalModelInfo = { id: string; name?: string; loaded: boolean; contextLength?: number; maximumContextLength?: number; images?: boolean; tools?: boolean; quantization?: string };
export type LocalModelDiscovery = { models: string[]; details?: LocalModelInfo[]; baseUrl?: string };
export type ZenPolicy = { revision: string; text: string; observedAt: string; source: string };
export const embeddingCandidate = 'openai/text-embedding-3-small';
export type Price = { input: number | null; output: number | null; baseFree: boolean; other: Record<string, number | null> };
export type ModelEndpoint = { provider: string; name: string; price: Price; parameters: string[]; contextLength: number; maxOutputTokens?: number };
export type IntelligenceScore = { value: number; benchmark: string; version: string | null; reasoning: string | null; modelRevision: string; source: string; observedAt: string };
export type ModelMetadata = {
  id: string; name: string; observedAt: string; modalities: string[]; endpoints: ModelEndpoint[];
  intelligence: IntelligenceScore | null; error?: string;
  reasoning?: { supportedEfforts: string[] | null; mandatory?: boolean };
  errorCode?: 'model_unavailable' | 'route_unavailable';
  router?: { kind: 'free-models'; price: Price; parameters: string[] };
};
export const modelReasoningEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ModelReasoningEffort = typeof modelReasoningEfforts[number];
export type ModelRoute = { model: string; providers: string[]; charging: 'free' | 'paid' | 'subscription' | 'local'; effort?: CodexEffort; nativeWeb?: boolean; reasoningEffort?: ModelReasoningEffort; routing?: 'free-models'; providerSelection?: 'automatic' | 'manual' };
export function modelRouteProviders(metadata: ModelMetadata | undefined, route: ModelRoute): string[] {
  return route.providerSelection === 'automatic' ? [...new Set(metadata?.endpoints.map(endpoint => endpoint.provider) ?? [])] : route.providers;
}
/** Keep the picker and dispatch on the same advertised model and provider capabilities. */
export function modelReasoningEffortsFor(metadata: ModelMetadata | undefined, route: ModelRoute): ModelReasoningEffort[] {
  if (!metadata?.reasoning) return [];
  const providers = modelRouteProviders(metadata, route);
  const matched = metadata.endpoints.filter(endpoint => providers.includes(endpoint.provider));
  const endpoints = [...new Map(matched.map(endpoint => [endpoint.provider, endpoint])).values()];
  const supported = endpoints.filter(endpoint => endpoint.parameters.includes('reasoning') && endpoint.parameters.includes('reasoning_effort'));
  if (!supported.length || route.providerSelection !== 'automatic' && (endpoints.length !== providers.length || supported.length !== endpoints.length)) return [];
  const advertised = metadata.reasoning.supportedEfforts;
  return modelReasoningEfforts.filter(effort => (advertised === null || advertised.includes(effort)) && !(effort === 'none' && metadata.reasoning!.mandatory));
}
export type ModelConfiguration = {
  version: 1;
  selected: string;
  routes: ModelRoute[];
  local?: LocalModelConfiguration;
  localModels?: LocalModelConfiguration[];
  embedding: { model: string; dimensions: number; generation: string; providers: string[] } | null;
  zenPolicy?: string;
  zenCharge?: { attemptId: string; cost: string; observedAt: string };
};
export type ModelState = { nativeWebSupported?: boolean; configurationRevision?: string; configuration: ModelConfiguration; catalog: ModelMetadata[]; openRouterModels?: OpenRouterModel[]; embeddingMetadata: ModelMetadata | null; configured: boolean; liveVerified: string[]; connections?: { openrouter: boolean; zen: boolean; opencodecli: boolean; codex?: boolean; local?: boolean }; local?: LocalModelDiscovery & { error?: string }; zenPolicy?: ZenPolicy | null; codex?: { available: boolean; error?: string; usedPercent: number | null } };
export type ModelUsage = { inputTokens: number | null; outputTokens: number | null; cachedInputTokens?: number; cacheWriteInputTokens?: number; cost: number | null; accounting: 'observed' | 'unknown'; inputScope?: 'request'; billing?: 'subscription'; costDecimal?: string; native?: Record<string, unknown>; accountingError?: string };
export type ToolFailure = { kind: 'json' | 'schema' | 'unknown_tool' | 'identity'; tool: string;
  issues: { path: string; schema: string; keyword: string; message: string }[] };
export type NativePublicWebGrant = {
  version: 1; policy: 'codex-native-public-web-v1'; taskId: string; taskRevision: number; generation: string; activationId: string; operationId: string;
};
export type NativeWebObservation = {
  id: string; threadId: string; turnId: string; state: 'started' | 'completed'; query: string;
  action: { type: 'search'; query?: string | null; queries?: string[] | null } | { type: 'openPage'; url?: string | null } | { type: 'findInPage'; url?: string | null; pattern?: string | null } | { type: 'other' } | null;
  results?: unknown[] | null;
};
export type NativePublicWebEvidence = {
  grant: NativePublicWebGrant;
  binding: { account: string; model: string; effort: CodexEffort; tier: 'default'; providerBase: string; catalog: string; executableVersion: string };
  observations: NativeWebObservation[]; observationCount?: number; derived: true; originalBodies: false; turnCompleted: boolean;
  release?: { released: false; processAttemptId?: string };
};
export type ModelAttempt = {
  nativePublicWeb?: NativePublicWebEvidence;
  nativeRelease?: { released: false; processAttemptId?: string };
  thinking?: { text: string; kind: 'reasoning' | 'summary'; truncated?: boolean };
  id: string; model: string; startedAt: string; endedAt?: string; providerId?: string; servedModel?: string;
  status: 'running' | 'complete' | 'limited' | 'refused' | 'failed' | 'interrupted';
  text: string; usage: ModelUsage; error?: string; continuation?: Record<string, unknown>;
  finishReason?: string; nativeFinishReason?: string;
  progress?: { phase: 'waiting' | 'reasoning' | 'responding' | 'tool-proposal'; updatedAt: string };
  accountingPending?: boolean;
  accounting?: { attempts: number; nextLookupAt: string; error?: string; conflict?: boolean; confirmations?: number };
  failure?: { code: string; retryable: boolean; retryAfterMs?: number; toolFailure?: ToolFailure };
  tools?: { id: string; name: string; arguments: Record<string, unknown> }[];
  route?: { configuration: ModelConfiguration['routes'][number]; metadata: ModelMetadata; policy?: ZenPolicy; local?: LocalModelConfiguration };
};
