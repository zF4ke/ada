import type { RecallReceipt } from '../../../../packages/protocol/src/retrieval.ts';

/** The actor needs the remaining obligations. The full audit stays in persistence. */
export function recallForModel(receipt: RecallReceipt) {
  return { id: receipt.id, mode: receipt.mode, facets: receipt.facets.map(({ id, query, at, status, reason }) => ({ id, query, at, status, reason })),
    gaps: receipt.gaps, stopReason: receipt.stopReason, freshness: receipt.freshness,
    remaining: { queries: Math.max(0, receipt.budget.maximumQueries - receipt.spent.queries), rounds: Math.max(0, receipt.budget.maximumRounds - receipt.spent.rounds),
      inputTokens: Math.max(0, receipt.budget.maximumInputTokens - receipt.spent.estimatedInputTokens) } };
}
