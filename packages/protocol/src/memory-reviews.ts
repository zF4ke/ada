import type { Task } from './work.ts';
export type MemoryReviewSeed = { recordId: string; revisionId: string; sequence: number; reason: 'changed-source' | 'import' | 'feedback' | 'outcome'; text: string };
export type MemoryReviews = { enabled: boolean; sequence: number; jobs: {
  cursor: number; id: string; taskId: string; triggerSequence: number; seeds: MemoryReviewSeed[]; createdAt: string; task?: Task;
}[]; nextCursor: number | null };
