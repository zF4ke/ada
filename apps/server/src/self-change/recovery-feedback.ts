import { ChangeBaseError } from './base-error.ts';

/** Preserve native failed-tool identity and offer recovery without executing it. */
export function selfChangeRecovery(error: unknown, tool: string) {
  if (!(error instanceof ChangeBaseError)) return;
  return {
    code: error.code, error: error.message, tool, proposalId: error.proposalId ?? null,
    currentBase: error.currentBase, candidateBase: error.candidateBase ?? null,
    recovery: error.proposalId ? {
      tool: 'rebase_self_change', arguments: { id: error.proposalId },
      preserves: ['original proposal', 'candidate edits', 'evaluator', 'historical evaluations'],
      next: ['Resolve any returned conflicts in the new candidate.', 'Evaluate both the new baseline and the new candidate. Historical passing evaluations do not qualify the rebased source.',
        'Build and package the new candidate, then stage the new proposal.'],
    } : null,
  };
}
