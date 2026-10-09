import type { ChangeBase } from '../../../../packages/protocol/src/self-change.ts';

/** Source adoption changed the candidate's base. Existing work remains available to rebase. */
export class ChangeBaseError extends Error {
  readonly code = 'base_changed';
  constructor(readonly currentBase: ChangeBase, readonly candidateBase?: ChangeBase, readonly proposalId?: string) {
    super('The change base has changed or was not recorded. Use rebase_self_change to carry this candidate onto the running source, resolve any conflicts, then evaluate and package the new candidate. Reading runtime_state and changing expected does not update a candidate.');
    this.name = 'ChangeBaseError';
  }
}
