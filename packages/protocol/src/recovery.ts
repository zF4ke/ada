export type CheckpointFile = { hash: string; bytes: number };
export type BuildIdentity = { version: string; commit: string | null; sourceHash: string; node: string };
export type Checkpoint = {
  version: 1; id: string; createdAt: string; runtimeVersion: string; schema: number;
  database: CheckpointFile; assets: CheckpointFile[]; retentionWarning?: string;
  build?: BuildIdentity;
};
export type CheckpointEntry = { id: string; pinned: boolean; checkpoint?: Checkpoint; error?: string; deletedRecords?: number };
export type RestoreResult = {
  id: string; checkpointId: string; restored: number; withdrawn: number;
  protectedRecords: number; newerInputs: number; retainedTasks: number;
};
