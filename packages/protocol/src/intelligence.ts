/** Artificial Analysis Intelligence Index. Scores are cached and refreshed at most once a day. */
export type IntelligenceState = { provider: 'artificialanalysis'; configured: boolean; observedAt: string | null; models: number; error?: string };
export type IntelligenceEntry = { slug: string; name: string; creator: string; value: number };

/** Lowercase, drop the provider prefix and route suffixes, and join words with hyphens. */
export function intelligenceKey(value: string) {
  return value.toLowerCase().replace(/^[^/]*\//, '').replace(/:[a-z-]+$/, '').replace(/\([^)]*\)/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

// Artificial Analysis lists one entry per reasoning level. The unsuffixed slug is the model's top level.
const levels = ['non-reasoning', 'reasoning', 'xhigh', 'high', 'medium', 'low', 'minimal', 'max'] as const;
const levelSuffix = new RegExp(`-(${levels.join('|')})$`);
const dateSuffix = /-\d{4}$/;

/** A slug without its reasoning level or release date, with and without a creator prefix such as "nvidia-". */
function families(entry: IntelligenceEntry) {
  const slug = entry.slug.toLowerCase().replace(levelSuffix, '').replace(dateSuffix, ''), creator = intelligenceKey(entry.creator);
  return creator && slug.startsWith(`${creator}-`) ? [slug, slug.slice(creator.length + 1)] : [slug];
}
const level = (entry: IntelligenceEntry) => levelSuffix.exec(entry.slug.toLowerCase())?.[1];

/**
 * Match a model to one entry: its own slug, then its family at the chosen reasoning level,
 * then its display name. Ambiguous matches stay unscored rather than guessing.
 */
export function findIntelligence(entries: IntelligenceEntry[], id: string, name?: string, effort?: string): IntelligenceEntry | undefined {
  const key = intelligenceKey(id);
  if (!key) return undefined;
  const wanted = effort && effort !== 'max' && effort !== 'ultra' && effort !== 'provider-default' ? effort : undefined;
  if (wanted) { const exact = entries.find(entry => entry.slug.toLowerCase() === `${key}-${wanted}`); if (exact) return exact; }
  const direct = entries.filter(entry => entry.slug.toLowerCase() === key);
  if (direct.length === 1) return direct[0];
  const related = entries.filter(entry => families(entry).some(slug => slug === key || slug === key.replace(dateSuffix, '')));
  const pick = (candidates: IntelligenceEntry[]) => {
    if (wanted) { const matching = candidates.filter(entry => level(entry) === wanted); if (matching.length === 1) return matching[0]; }
    const top = candidates.filter(entry => !level(entry));
    return top.length === 1 ? top[0] : candidates.length === 1 ? candidates[0] : undefined;
  };
  const byFamily = pick(related);
  if (byFamily) return byFamily;
  if (!name) return undefined;
  const named = intelligenceKey(name.replace(/^[^:]*:\s*/, ''));
  return pick(entries.filter(entry => intelligenceKey(entry.name) === named));
}
