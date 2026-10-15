export type { ThreadHistoryProvider, LocalThread } from '../../../../packages/protocol/src/thread-history.ts';
export class ThreadHistoryError extends Error {}
export type ThreadListPosition = { updatedAt: string; id: string };
export type ThreadMessage = {
  id: string; role: 'user' | 'assistant'; text: string; occurredAt: string;
};
export type ThreadMessagePage = { messages: ThreadMessage[]; nextCursor: number | null };
export type ThreadHistoryLocations = { t3Database: string; codexDatabase: string; codexHistoryDatabase: string };
export const threadHistoryPolicy = {
  recentDays: 30, previewThreads: 40, maximumThreads: 100, messagesPerPage: 50,
  maximumMessageCharacters: 256_000, maximumPageCharacters: 1_000_000,
  maximumMessageJsonCharacters: 2_000_000,
  searchRowsPerPage: 200, searchMatchesPerPage: 20, searchPageCharacters: 4_000_000, searchExcerptCharacters: 320,
} as const;

export function historyCursor(value = 0) {
  if (!Number.isSafeInteger(value) || value < 0) throw new ThreadHistoryError('Invalid thread history cursor.');
  return value;
}

export function messageText(value: unknown): string {
  if (typeof value !== 'string') throw new ThreadHistoryError('Unsupported thread message format.');
  if (value.length > threadHistoryPolicy.maximumMessageCharacters) {
    throw new ThreadHistoryError('This message exceeds the thread import page limit. Its text was not truncated.');
  }
  return value;
}
