export type ChangeCriteria = { id: string; description: string; required: boolean };
export type ChangeCommitMessage = { subject: string; body: string };
export type ReleaseReference = { id: string; hash: string };
export type ChangeBase = { runtime: ReleaseReference | null; engine: ReleaseReference | null; sourceHash: string };
export type RuntimeSelection = { version: 1; current: ReleaseReference | null; previous: ReleaseReference | null; provisional: boolean; checkpointId: string; adoptedAt: string; recoveryReason?: string };
export type RuntimeSwitch = { id: string; taskId: string | null; createdAt: string; target: ReleaseReference | null; expected: ReleaseReference | null; mode: 'adopt' | 'restore'; reason: string };
export type RuntimeRecoveryState = { selection: RuntimeSelection | null; build?: { version: string; commit: string | null }; desktop?: { reference: ReleaseReference | null; observedAt: string; error?: string }; changes: { id: string; mode: 'adopt' | 'restore'; status: 'pending' | 'adopted' | 'failed' | 'rejected'; createdAt: string; error?: string }[]; engines?: Omit<RuntimeRecoveryState, 'engines'> };
export type ChangeProposal = {
  version: 1; id: string; taskId: string; createdAt: string;
  benefit: string; affectedBehavior: string[]; uncertainty: string;
  repository: string; baselineCommit: string; workspace: string;
  base?: ChangeBase;
  evaluator: { hash: string; bytes: number }; criteria: ChangeCriteria[];
};
export type ChangeObservation = {
  checks: { id: string; passed: boolean; detail: string }[];
  artifacts: { name: string; value: unknown }[];
};
export type ChangeEvaluation = {
  executionDesktop?: { mode: 'isolated'; geometryScope: 'private-desktop'; ownerPlacementVerified: false };
  version: 1; id: string; proposalId: string; createdAt: string; evaluatorHash: string;
  side: 'baseline' | 'candidate'; sourceHash: string;
  outcome: 'passed' | 'failed' | 'cancelled' | 'uncertain'; released: boolean;
  checks: ChangeObservation['checks']; artifacts: ChangeObservation['artifacts'];
  stdout: string; stderr: string; error?: string;
};
