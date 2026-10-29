/** Artificial Analysis Intelligence Index. Scores are cached and refreshed at most once a day. */
export type IntelligenceState = { provider: 'artificialanalysis'; configured: boolean; observedAt: string | null; models: number; error?: string };
export type IntelligenceEntry = { slug: string; name: string; creator: string; value: number };

/** Lowercase, drop the provider prefix and route suffixes, and join words with hyphens. */
export function intelligenceKey(value: string) {
  return value.toLowerCase().replace(/^[^/]*\//, '').replace(/:[a-z-]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Match by model identity first, then by display name. Ambiguous matches stay unscored. */
export function findIntelligence(entries: IntelligenceEntry[], id: string, name?: string): IntelligenceEntry | undefined {
  const pick = (key: string, field: (entry: IntelligenceEntry) => string) => {
    if (!key) return undefined;
    const matches = entries.filter(entry => intelligenceKey(field(entry)) === key);
    return matches.length === 1 ? matches[0] : undefined;
  };
  return pick(intelligenceKey(id), entry => entry.slug) ?? (name ? pick(intelligenceKey(name), entry => entry.name) : undefined);
}
