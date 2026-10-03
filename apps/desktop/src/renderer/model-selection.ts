import { allModelChoices, isCodexModel, isLocalModel, type ModelState } from '../../../../packages/protocol/src/models.ts';

export async function selectModelRoute(state: ModelState, id: string, refresh: () => Promise<ModelState>,
  configure: (configuration: ModelState['configuration']) => Promise<ModelState>): Promise<{ state: ModelState; error?: string }> {
  let current = state;
  let metadata = current.catalog.find(model => model.id === id);
  if (!metadata?.endpoints.length && !current.configuration.routes.some(route => route.model === id)) {
    current = await refresh();
    metadata = current.catalog.find(model => model.id === id);
  }
  const endpoint = metadata?.endpoints[0];
  const choice = allModelChoices.find(model => model.id === id)!;
  if (!endpoint && !current.configuration.routes.some(route => route.model === id)) {
    return { state: current, error: metadata?.error ?? `${choice.name} is unavailable right now.` };
  }
  const configuration = current.configuration;
  const routes = configuration.routes.some(route => route.model === id) ? configuration.routes :
    [...configuration.routes, { model: id, providers: [endpoint!.provider], charging: isLocalModel(id) ? 'local' as const : isCodexModel(id) ? 'subscription' as const : choice.free ? 'free' as const : 'paid' as const }];
  return { state: await configure({ ...configuration, selected: id, routes }) };
}
