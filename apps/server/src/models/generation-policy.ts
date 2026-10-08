import type { ModelMetadata, ModelRoute, ModelReasoningEffort } from '../../../../packages/protocol/src/models.ts';
import { ModelError } from './json.ts';

export type ModelGeneration = { maxOutputTokens?: number; reasoningEffort?: ModelReasoningEffort };

/** Owner choices apply to every request. Unspecified settings stay at provider defaults. */
export function routeGeneration(generation: ModelGeneration | undefined, metadata: ModelMetadata, route: ModelRoute): ModelGeneration | undefined {
  const reasoningEffort = route.reasoningEffort ?? generation?.reasoningEffort;
  if (generation?.maxOutputTokens === undefined && reasoningEffort === undefined) return undefined;
  const endpoints = metadata.endpoints.filter(endpoint => route.providers.includes(endpoint.provider));
  const limits = endpoints.flatMap(endpoint => endpoint.maxOutputTokens ? [endpoint.maxOutputTokens] : []);
  const efforts = metadata.reasoning?.supportedEfforts;
  const supportsReasoning = reasoningEffort !== undefined && (efforts === null || efforts?.includes(reasoningEffort)) &&
    endpoints.length > 0 && endpoints.every(endpoint => endpoint.parameters.includes('reasoning') && endpoint.parameters.includes('reasoning_effort'));
  if (reasoningEffort !== undefined && !supportsReasoning) throw new ModelError('capability_unavailable', 'The selected model and provider route do not advertise support for this reasoning effort. Choose provider defaults or a supported effort.');
  return { ...(generation?.maxOutputTokens !== undefined ? { maxOutputTokens: Math.min(generation.maxOutputTokens, ...limits) } : {}), ...(reasoningEffort !== undefined ? { reasoningEffort } : {}) };
}
