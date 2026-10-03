import type { LocalModelConfiguration } from './models.ts';

/** Validation bounds describe Ada's supported settings, not a model's advertised capacity. */
// Bound identity and saved-entry sizes so configuration stays a small retained settings document.
export const localModelLimits = { minContext: 1024, maxContext: 1_048_576, minOutput: 256,
  maxModelIdCharacters: 512, maximumSavedModels: 128 } as const;
/** Starting values for an unknown model. The owner must match the runtime's actual loaded window. */
export const localModelDefaultLimits = { contextLength: 32_768, maxOutputTokens: 2048 } as const;
export function localModelDefaults(overrides: Partial<LocalModelConfiguration> = {}): LocalModelConfiguration {
  return { baseUrl: 'http://127.0.0.1:1234/v1', model: '', ...localModelDefaultLimits, images: false, generationProfile: 'server', ...overrides };
}
function endpoint(baseUrl: string) {
  try { return new URL(baseUrl.trim()).href.replace(/\/$/, ''); }
  catch { return baseUrl.trim().replace(/\/$/, ''); }
}
export function localModelSettingsKey(profile: Pick<LocalModelConfiguration, 'baseUrl' | 'model'>): string {
  return JSON.stringify([endpoint(profile.baseUrl), profile.model.trim()]);
}
export function saveLocalModelSettings(profiles: readonly LocalModelConfiguration[], profile: LocalModelConfiguration): LocalModelConfiguration[] {
  const key = localModelSettingsKey(profile);
  return [...profiles.filter(saved => localModelSettingsKey(saved) !== key), { ...profile }];
}
export function localModelSettingsFor(baseUrl: string, model: string, profiles: readonly LocalModelConfiguration[]): LocalModelConfiguration {
  const key = localModelSettingsKey({ baseUrl, model });
  const saved = profiles.find(profile => localModelSettingsKey(profile) === key);
  return saved ? { ...saved, baseUrl, model } : localModelDefaults({ baseUrl, model });
}
