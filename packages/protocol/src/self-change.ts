export type ChangeCriteria = { id: string; description: string; required: boolean };
export type ChangeProposal = {
  version: 1; id: string; taskId: string; createdAt: string;
  benefit: string; affectedBehavior: string[]; uncertainty: string;
  repository: string; baselineCommit: string; workspace: string;
  evaluator: { hash: string; bytes: number }; criteria: ChangeCriteria[];
};
export type ChangeObservation = {
  checks: { id: string; passed: boolean; detail: string }[];
  artifacts: { name: string; value: unknown }[];
};
export type ChangeEvaluation = {
  version: 1; id: string; proposalId: string; createdAt: string; evaluatorHash: string;
  side: 'baseline' | 'candidate'; sourceHash: string;
  outcome: 'passed' | 'failed' | 'cancelled' | 'uncertain'; released: boolean;
  checks: ChangeObservation['checks']; artifacts: ChangeObservation['artifacts'];
  stdout: string; stderr: string; error?: string;
};
