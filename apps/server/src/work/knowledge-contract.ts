const object = (value: unknown): Record<string, unknown> | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

/** Minimum decidable offer. Omitted content requires inspection, never an invented review. */
export function minimumKnowledgeContract(value: unknown) {
  const references = new Map<string, Record<string, unknown>>();
  const optionalProse = new Set(['quote', 'purpose', 'summary', 'goal', 'reason', 'label', 'qualification']);
  function project(item: unknown): unknown {
    if (Array.isArray(item)) return item.map(project);
    const record = object(item);
    if (!record) return item;
    if (typeof record.recordId === 'string') {
      const ref = { recordId: record.recordId, ...(typeof record.revisionId === 'string' ? { revisionId: record.revisionId } : {}) };
      references.set(JSON.stringify(ref), ref);
      if (record.content || record.recordOmitted) {
        const content = object(record.content);
        return { ...ref, kind: record.kind, origin: record.origin, status: record.status, needsReview: record.needsReview,
          validFrom: record.validFrom, validUntil: record.validUntil, validity: record.validity,
          ...(content ? { content: { kind: content.kind, mode: content.mode, uncertainty: content.uncertainty, scope: content.scope } } : {}),
          links: project(record.links), recordOmitted: true,
          retrieval: { tool: 'inspect_knowledge', ...ref } };
      }
    }
    const projected: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(record)) {
      if (['passages', 'changedEvidence'].includes(key)) { projected[`${key}Omitted`] = true; continue; }
      if (optionalProse.has(key) && typeof child === 'string' && child.length) { projected[`${key}Omitted`] = true; continue; }
      projected[key] = project(child);
    }
    return projected;
  }
  const projected = object(project(value));
  return { ...projected, omitted: true, references: [...references.values()] };
}
