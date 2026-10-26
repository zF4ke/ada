import type { RecallReceipt, RecallRef } from '../../../../packages/protocol/src/retrieval.ts';

type GapSummary = Pick<RecallReceipt['gaps'][number], 'kind' | 'facetId' | 'message'> & { count: number; references: RecallRef[]; referencesOmitted: number };

/** The actor needs the remaining obligations. The full audit stays in persistence. */
export function recallForModel(receipt: RecallReceipt) {
  const groups = new Map<string, GapSummary>(), seen = new Map<string, Set<string>>();
  for (const gap of receipt.gaps) {
    const key = JSON.stringify([gap.kind, gap.facetId]);
    const group: GapSummary = groups.get(key) ?? { kind: gap.kind, ...(gap.facetId ? { facetId: gap.facetId } : {}), message: gap.message, count: 0, references: [], referencesOmitted: 0 };
    const references = seen.get(key) ?? new Set<string>(); seen.set(key, references);
    group.count++;
    for (const reference of gap.references ?? []) {
      const identity = JSON.stringify([reference.recordId, reference.revisionId]);
      if (references.has(identity)) continue;
      references.add(identity);
      if (group.references.length < 4) group.references.push({ recordId: reference.recordId, revisionId: reference.revisionId }); else group.referencesOmitted++;
    }
    groups.set(key, group);
  }
  return { id: receipt.id, mode: receipt.mode, facets: receipt.facets.map(({ id, query, at, status, reason }) => ({ id, query, at, status, reason })),
    gaps: [...groups.values()], totalGaps: receipt.gaps.length, stopReason: receipt.stopReason, freshness: receipt.freshness,
    remaining: { queries: Math.max(0, receipt.budget.maximumQueries - receipt.spent.queries), rounds: Math.max(0, receipt.budget.maximumRounds - receipt.spent.rounds),
      inputTokens: Math.max(0, receipt.budget.maximumInputTokens - receipt.spent.estimatedInputTokens) } };
}
