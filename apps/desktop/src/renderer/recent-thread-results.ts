import type { LocalThread, ThreadHistorySearch } from '../../../../packages/protocol/src/thread-history.ts';

export const threadIdentity = (thread: LocalThread) => `${thread.provider}:${thread.id}`;
export function uniqueThreadResults(threads: LocalThread[]) {
  const nativeIds = new Set(threads.filter(thread => thread.provider === 't3code').map(thread => thread.nativeThreadId).filter(Boolean));
  return [...new Map(threads.filter(thread => thread.provider !== 'codex' || !nativeIds.has(thread.id))
    .map(thread => [threadIdentity(thread), thread])).values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}
export function searchThreadExcerpts(matches: ThreadHistorySearch['matches']) {
  return Object.fromEntries(matches.map(match => [threadIdentity(match.thread), `${match.role === 'user' ? 'You' : 'Assistant'}: ${match.excerpt}`]));
}
export function continuedThreadSelection(previous: LocalThread[], selected: string[], next: LocalThread[]) {
  const shown = new Set(previous.map(threadIdentity)), chosen = new Set(selected);
  return next.filter(thread => {
    const identities = [threadIdentity(thread), ...(thread.provider === 't3code' && thread.nativeThreadId ? [`codex:${thread.nativeThreadId}`] : [])];
    return identities.some(id => chosen.has(id)) || !identities.some(id => shown.has(id));
  }).map(threadIdentity);
}
