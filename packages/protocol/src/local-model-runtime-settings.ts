import type { LocalModelConfiguration, LocalModelInfo } from './models.ts';
import { localModelLimits } from './local-model-settings.ts';

export function loadedLocalContext(info?: LocalModelInfo): number | undefined {
  const context = info?.contextLength;
  return info?.loaded && typeof context === 'number' && Number.isInteger(context) && context >= localModelLimits.minContext && context <= localModelLimits.maxContext ? context : undefined;
}

/** Discovery supplies capabilities for new models. Saved image choices remain explicit owner settings. */
export function localModelRuntimeSettings(configuration: LocalModelConfiguration, info: LocalModelInfo | undefined, preserveImages: boolean): LocalModelConfiguration {
  if (info?.id !== configuration.model) info = undefined;
  return { ...configuration, contextLength: loadedLocalContext(info) ?? configuration.contextLength,
    images: preserveImages ? configuration.images : info?.images ?? configuration.images };
}
