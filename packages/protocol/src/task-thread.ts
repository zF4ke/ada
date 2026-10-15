export type TaskThreadItem = {
  cursor: number; id: string; at: string; endedAt: string | null; name: string;
  outcome: string; text: string | null; thinking: string | null;
  truncated: boolean; retryAt: string | null;
  proposals: string[];
  preview?: string | null;
  calls?: { id: string | null; name: string; preview: string | null }[];
  origin?: { modelAttemptId: string; callId: string };
};
export type TaskThreadPage = { items: TaskThreadItem[]; olderCursor: number | null };
export type TaskThreadEvidence = { fields: { cursor: number; path: string; text: string; nextOffset: number | null }[]; nextCursor: number | null };
export type TaskThreadEvidenceQuery = { after?: number; field?: number; offset?: number; call?: number };
