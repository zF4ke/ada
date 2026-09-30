import type { KnowledgePassage } from '../../../../packages/protocol/src/retrieval.ts';

/** Model context carries exact excerpts; canonical source bodies stay inspectable in persistence. */
export function knowledgeForModel(value: unknown): unknown {
  const passages = new Map<string, KnowledgePassage[]>();
  function collect(item: unknown) {
    if (!item || typeof item !== 'object') return;
    if (Array.isArray(item)) { for (const child of item) collect(child); return; }
    const object = item as Record<string, unknown>;
    if (Array.isArray(object.passages)) for (const passage of object.passages as KnowledgePassage[]) {
      const existing = passages.get(passage.revisionId) ?? [];
      if (!existing.some(prior => prior.start === passage.start && prior.end === passage.end)) existing.push(passage);
      passages.set(passage.revisionId, existing);
    }
    for (const child of Object.values(object)) collect(child);
  }
  collect(value);
  function project(item: unknown): unknown {
    if (!item || typeof item !== 'object') return item;
    if (Array.isArray(item)) return item.map(project);
    const object = item as Record<string, unknown>, content = object.content as Record<string, unknown> | undefined;
    const slices = typeof object.revisionId === 'string' ? passages.get(object.revisionId) : undefined;
    if (object.kind === 'source' && content?.kind === 'source' && typeof content.text === 'string' && content.text.length > 6000 && slices?.length) {
      return { ...object, content: { ...content, text: '' }, sourceTextOmitted: true, passages: slices,
        sourceInspection: { recordId: object.recordId, revisionId: object.revisionId, totalLength: content.text.length, offsetUnit: 'utf16' } };
    }
    return Object.fromEntries(Object.entries(object).map(([key, child]) => [key, project(child)]));
  }
  return project(value);
}
