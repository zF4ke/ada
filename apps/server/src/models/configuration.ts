import { modelChoices, defaultFreeRoute, freeRouterChoice, allModelChoices, cliChoice, isCodexModel, codexEffortsFor, embeddingCandidate, isLocalModel, localChoice, type ModelConfiguration } from '../../../../packages/protocol/src/models.ts';
import { ModelError, object, strings } from './json.ts';
import { validateLocalConfiguration } from './local.ts';
import { localModelSettingsKey, localModelLimits, saveLocalModelSettings } from '../../../../packages/protocol/src/local-model-settings.ts';
import { migrateModelConfiguration } from './configuration-migrations.ts';
import { modelReasoningEfforts, type ModelReasoningEffort } from '../../../../packages/protocol/src/models.ts';
import { isOpenRouterModel } from '../../../../packages/protocol/src/models.ts';
export function defaultConfiguration(): ModelConfiguration {
  return { version: 1, selected: modelChoices[0].id, routes: [defaultFreeRoute()], embedding: null };
}
/** Migrate the single local entry and preserve saved per-model settings for older callers. */
export function retainLocalModelSettings(configuration: ModelConfiguration, previous?: ModelConfiguration): ModelConfiguration {
  let profiles = configuration.localModels ?? previous?.localModels ?? [];
  if (!configuration.localModels && previous?.local) profiles = saveLocalModelSettings(profiles, previous.local);
  if (configuration.local) profiles = saveLocalModelSettings(profiles, configuration.local);
  if (profiles.length > localModelLimits.maximumSavedModels) throw new ModelError('invalid_configuration', 'Too many saved local models.');
  return profiles.length || configuration.localModels ? { ...configuration, localModels: profiles } : configuration;
}
export function validateConfiguration(raw: unknown): ModelConfiguration {
  const value = migrateModelConfiguration(raw);
  if (value.version !== 1 || typeof value.selected !== 'string' || !Array.isArray(value.routes) || value.routes.length > 100) throw new ModelError('invalid_configuration', 'Invalid model settings.');
  const identities = new Set<string>();
  const routes = value.routes.map(raw => {
    const route = object(raw), choice = allModelChoices.find(choice => choice.id === route.model) ?? (typeof route.model === 'string' && (isOpenRouterModel(route.model) || isCodexModel(route.model)) ? { id: route.model, free: route.charging === 'free' } : undefined);
    const router = choice?.id === freeRouterChoice.id;
    const automatic = Boolean(choice && isOpenRouterModel(choice.id) && !router);
    if (route.providerSelection !== undefined && (!automatic || !['automatic', 'manual'].includes(String(route.providerSelection)))) {
      throw new ModelError('invalid_configuration', 'Choose automatic routing or a manual provider selection for an OpenRouter model.');
    }
    const providerSelection = automatic ? route.providerSelection === 'manual' ? 'manual' as const : 'automatic' as const : undefined;
    if (router ? route.routing !== 'free-models' || !Array.isArray(route.providers) || route.providers.length !== 0 : route.routing !== undefined) {
      throw new ModelError('invalid_configuration', 'Choose the exact free router or an explicit provider route.');
    }
    if (!choice || identities.has(choice.id) || route.charging !== (isLocalModel(choice.id) ? 'local' : isCodexModel(choice.id) ? 'subscription' : choice.free ? 'free' : 'paid') || !Array.isArray(route.providers) ||
      !router && providerSelection !== 'automatic' && !route.providers.length || !route.providers.every(value => typeof value === 'string' && /^[a-z0-9./_-]+$/i.test(value)) || new Set(route.providers).size !== route.providers.length) {
      throw new ModelError('invalid_configuration', 'Choose an available model and explicit provider route.');
    }
    identities.add(choice.id);
    if (choice.id === cliChoice.id && (route.providers.length !== 1 || route.providers[0] !== 'opencodecli')) throw new ModelError('invalid_configuration', 'Use the exact CLI free route.');
    if (isLocalModel(choice.id) && (route.providers.length !== 1 || route.providers[0] !== 'local')) throw new ModelError('invalid_configuration', 'Use the exact local server route.');
    if (isCodexModel(choice.id) && (route.providers.length !== 1 || route.providers[0] !== 'codex')) throw new ModelError('invalid_configuration', 'Use the exact Codex subscription route.');
    if (route.effort !== undefined && (!isCodexModel(choice.id) || !codexEffortsFor(choice.id).includes(route.effort as never))) throw new ModelError('invalid_configuration', 'This reasoning level is unavailable for the selected model.');
    if (route.nativeWeb !== undefined && (!isCodexModel(choice.id) || typeof route.nativeWeb !== 'boolean')) throw new ModelError('invalid_configuration', 'Native public web reads require a Codex route.');
    if (route.reasoningEffort !== undefined && (router || isLocalModel(choice.id) || isCodexModel(choice.id) || choice.id === cliChoice.id || !modelReasoningEfforts.includes(route.reasoningEffort as ModelReasoningEffort))) throw new ModelError('invalid_configuration', 'Choose a supported cloud reasoning effort for an explicit provider route.');
    return { model: choice.id, providers: strings(route.providers), charging: isLocalModel(choice.id) ? 'local' as const : isCodexModel(choice.id) ? 'subscription' as const : choice.free ? 'free' as const : 'paid' as const,
      ...(router ? { routing: 'free-models' as const } : {}),
      ...(providerSelection ? { providerSelection, providers: providerSelection === 'automatic' ? [] : strings(route.providers) } : {}),
      ...(route.effort ? { effort: route.effort as import('../../../../packages/protocol/src/models.ts').CodexEffort } : {}),
      ...(route.nativeWeb !== undefined ? { nativeWeb: route.nativeWeb as boolean } : {}),
      ...(route.reasoningEffort ? { reasoningEffort: route.reasoningEffort as ModelReasoningEffort } : {}) };
  });
  const local = value.local === undefined ? undefined : validateLocalConfiguration(value.local);
  let localModels: ModelConfiguration['localModels'];
  if (value.localModels !== undefined) {
    if (!Array.isArray(value.localModels) || value.localModels.length > localModelLimits.maximumSavedModels) throw new ModelError('invalid_configuration', 'Invalid saved local models.');
    localModels = value.localModels.map(validateLocalConfiguration);
    const keys = localModels.map(localModelSettingsKey);
    if (new Set(keys).size !== keys.length) throw new ModelError('invalid_configuration', 'Each local model needs one settings entry per server.');
  }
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
  return { version: 1, selected: value.selected, routes, embedding, ...(local ? { local } : {}), ...(localModels ? { localModels } : {}), ...(typeof value.zenPolicy === 'string' ? { zenPolicy: value.zenPolicy } : {}), ...(zenCharge ? { zenCharge } : {}) };
}
