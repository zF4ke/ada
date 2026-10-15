export type ThreadHistoryProvider = 't3code' | 'codex';
export type LocalThread = {
  provider: ThreadHistoryProvider; id: string; title: string; project: string;
  createdAt: string; updatedAt: string; nativeThreadId?: string; archived?: boolean;
  overlapCheck?: 'unavailable';
};
export type ThreadHistoryPreview = { threads: LocalThread[]; nextCursor: string | null };
export type ThreadHistoryListOptions = { since?: string; allHistory?: boolean; limit?: number; cursor?: string };
export type ThreadHistorySearchRequest = ThreadHistoryListOptions & { provider: ThreadHistoryProvider; query: string };
export type ThreadHistorySearch = {
  matches: { thread: LocalThread; messageId: string; readCursor: number; role: 'user' | 'assistant'; occurredAt: string; excerpt: string; start: number; end: number }[];
  nextCursor: string | null;
  coverage: { scannedRows: number; searchedMessages: number; skippedMessages: number; complete: boolean; since: string };
};
export type ThreadHistoryPage = {
  thread: LocalThread; namespace: string;
  records: { id: string; author: string; occurredAt: string; text: string }[];
  nextCursor: number | null;
};
export type ThreadHistoryImport = {
  thread: LocalThread; imported: number; unchanged: number; nextCursor: number | null;
  records: { externalId: string; recordId: string; revisionId: string }[];
};
export type ThreadHistoryRequest = { provider: ThreadHistoryProvider; id: string; cursor?: number };
