/** Profiles apply only when the owner selects them for the configured local route. */
export const localGenerationProfiles = [
  { id: 'server', label: 'Server defaults', nativeChatParameters: {} },
  { id: 'qwen35', label: 'Qwen 3.5', sourceUrl: 'https://huggingface.co/Qwen/Qwen3.5-9B',
    nativeChatParameters: { temperature: 1, top_p: .95, top_k: 20, presence_penalty: 1.5, repeat_penalty: 1 } },
] as const;
export type LocalGenerationProfile = typeof localGenerationProfiles[number]['id'];

export function localGenerationParameters(profile: LocalGenerationProfile = 'server'): Record<string, number> {
  return { ...localGenerationProfiles.find(candidate => candidate.id === profile)!.nativeChatParameters };
}
