import type { Task } from './work.ts';
export type MemoryReviewSeed = { recordId: string; revisionId: string; sequence: number; reason: 'new-source' | 'changed-source' | 'import' | 'feedback' | 'outcome' | 'revisit'; text: string };
export type MemoryReviewPolicy = { minimumIntervalSeconds: number; idleSeconds: number; revisitIntervalSeconds: number; maxTriggers: number; maxModelCalls: number };
export type MemoryReviewConfiguration = { enabled?: boolean; policy?: MemoryReviewPolicy };
export type MemoryReviewCadence = { state: 'paused' | 'owner-active' | 'reviewing' | 'queued' | 'blocked' | 'idle'; lastStartedAt: string | null; nextReviewAt: string; nextRevisitAt: string; pendingRecords: number };
export type MemoryReviews = { enabled: boolean; sequence: number; policy?: MemoryReviewPolicy; cadence?: MemoryReviewCadence; jobs: {
  cursor: number; id: string; taskId: string; triggerSequence: number; seeds: MemoryReviewSeed[]; createdAt: string; task?: Task; budget?: { used: number; limit: number };
}[]; nextCursor: number | null };
