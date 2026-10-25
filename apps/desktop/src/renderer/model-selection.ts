import { configuredModelChoices, isOpenRouterModel, defaultFreeRoute, freeRouterChoice, isCodexModel, isLocalModel, type ModelState } from '../../../../packages/protocol/src/models.ts';

export async function selectModelRoute(state: ModelState, id: string, refresh: () => Promise<ModelState>,
  configure: (configuration: ModelState['configuration']) => Promise<ModelState>): Promise<{ state: ModelState; error?: string }> {
  let current = state;
  let metadata = current.catalog.find(model => model.id === id);
  if (!metadata?.endpoints.length && !metadata?.router && !current.configuration.routes.some(route => route.model === id)) {
    current = await refresh();
    metadata = current.catalog.find(model => model.id === id);
  }
  const endpoint = metadata?.endpoints[0];
  const choice = configuredModelChoices(current).find(model => model.id === id) ?? current.openRouterModels?.find(model => model.id === id) ?? { id, name: id, free: false };
  const router = id === freeRouterChoice.id && metadata?.router?.kind === 'free-models';
  if (!endpoint && !router && !current.configuration.routes.some(route => route.model === id)) {
    return { state: current, error: metadata?.error ?? `${choice.name} is unavailable right now.` };
  }
  const configuration = current.configuration;
  const automatic = id !== freeRouterChoice.id && isOpenRouterModel(id);
  const routes = configuration.routes.some(route => route.model === id) ? configuration.routes.map(route =>
    route.model === id && automatic ? { ...route, providers: [], providerSelection: 'automatic' as const } : route) :
    [...configuration.routes, router ? defaultFreeRoute()
      : { model: id, providers: automatic ? [] : [endpoint!.provider], ...(automatic ? { providerSelection: 'automatic' as const } : {}),
        charging: isLocalModel(id) ? 'local' as const : isCodexModel(id) ? 'subscription' as const : choice.free ? 'free' as const : 'paid' as const }];
  return { state: await configure({ ...configuration, selected: id, routes }) };
}
