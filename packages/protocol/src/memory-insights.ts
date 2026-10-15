export const memoryInsightPageSize = 20;

export type MemoryInsight = {
  id: string; kind: 'contradiction' | 'question' | 'connection'; text: string; createdAt: string;
  taskId: string; evidence: { recordId: string; revisionId: string }[]; triggerRecordIds: string[];
};
export type MemoryInsightPage = { items: MemoryInsight[]; nextCursor: number | null };
