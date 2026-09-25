export type CheckpointFile = { hash: string; bytes: number };
export type Checkpoint = {
  version: 1; id: string; createdAt: string; runtimeVersion: string; schema: number;
  database: CheckpointFile; assets: CheckpointFile[]; retentionWarning?: string;
};
export type CheckpointEntry = { id: string; pinned: boolean; checkpoint?: Checkpoint; error?: string; deletedRecords?: number };
