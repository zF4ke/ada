import { freeRouterChoice, defaultFreeRoute, codexSolChoice, zenChoice, cliChoice } from '../../../../packages/protocol/src/models.ts';
import { ModelError, object } from './json.ts';

const retiredSol = 'codex/gpt-6-sol';
const retiredFree = 'qwen/qwen3.8-27b:free';

/** Retired choices migrate without changing other enabled routes or their reasoning settings. */
export function migrateModelConfiguration(raw: unknown) {
  const value = object(raw);
  if (!Array.isArray(value.routes)) return value;
  const existing = new Set(value.routes.map(route => object(route).model));
  let selected = value.selected;
  const routes = value.routes.flatMap(rawRoute => {
    const route = { ...object(rawRoute) };
    let replacement: string | undefined;
    if (route.model === retiredSol) {
      if (route.charging !== 'subscription' || !Array.isArray(route.providers) || route.providers.length !== 1 || route.providers[0] !== 'codex')
        throw new ModelError('invalid_configuration', 'Use the exact Codex subscription route.');
      replacement = codexSolChoice.id;
    } else if (route.model === retiredFree && route.providerSelection === undefined) {
      if (route.charging !== 'free' || !Array.isArray(route.providers) || !route.providers.length || route.effort !== undefined || route.routing !== undefined)
        throw new ModelError('invalid_configuration', 'Use an explicit free provider route.');
      replacement = freeRouterChoice.id;
      const replacementRoute = defaultFreeRoute();
      route.providers = replacementRoute.providers; route.routing = replacementRoute.routing;
    } else if (route.model === zenChoice.id) {
      replacement = cliChoice.id;
      route.providers = ['opencodecli'];
      route.charging = 'free';
    }
    if (!replacement) return [route];
    if (selected === route.model) selected = replacement;
    return existing.has(replacement) ? [] : [{ ...route, model: replacement }];
  });
  return { ...value, selected, routes };
}
