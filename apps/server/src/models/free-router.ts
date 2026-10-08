import { freeRouterChoice, type ModelMetadata, type ModelRoute, type Price } from '../../../../packages/protocol/src/models.ts';
import { ModelError, object, strings } from './json.ts';

/** Virtual routing has model-level prices, no provider endpoint and no fixed model capacity. */
export function freeRouterMetadata(raw: Record<string, unknown>, price: Price): ModelMetadata {
  return { id: freeRouterChoice.id, name: freeRouterChoice.name, observedAt: new Date().toISOString(),
    modalities: strings(object(raw.architecture).input_modalities), endpoints: [], intelligence: null,
    router: { kind: 'free-models', price, parameters: strings(raw.supported_parameters) } };
}

export function admitFreeRouter(route: ModelRoute, metadata: ModelMetadata, capabilities: { tools: boolean; images: boolean }) {
  if (route.model !== freeRouterChoice.id || route.routing !== 'free-models' || route.providers.length || route.charging !== 'free' || metadata.id !== route.model || metadata.router?.kind !== 'free-models') {
    throw new ModelError('route_unavailable', 'Use the explicit free-models router route.');
  }
  const { price, parameters } = metadata.router;
  if (!price.baseFree || price.input !== 0 || price.output !== 0 || Object.values(price.other).some(value => value !== 0)) {
    throw new ModelError('price_changed', 'The free models router is no longer verified free. Your work is retained.');
  }
  if (capabilities.tools && (!parameters.includes('tools') || !parameters.includes('tool_choice')) || capabilities.images && !metadata.modalities.includes('image')) {
    throw new ModelError('capability_unavailable', 'The free models router does not currently support this request.');
  }
  return { allow_fallbacks: false, require_parameters: true,
    max_price: { prompt: '0', completion: '0', request: '0', image: '0', audio: '0' } };
}
