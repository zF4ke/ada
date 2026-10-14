import type { TaskThreadItem, TaskThreadPage } from '../../../../packages/protocol/src/task-thread.ts';

export type ThreadGap = { before: number; after: number };
export type ThreadPages = { items: TaskThreadItem[]; older: number | null; gaps: ThreadGap[] };
export const emptyThreadPages = (): ThreadPages => ({ items: [], older: null, gaps: [] });
function merge(items: TaskThreadItem[], next: TaskThreadItem[]) {
  const merged = new Map(items.map(item => [item.id, item]));
  for (const item of next) merged.set(item.id, item);
  return [...merged.values()].sort((a, b) => a.cursor - b.cursor);
}
export function mergeLatestThread(previous: ThreadPages, page: TaskThreadPage): ThreadPages {
  if (!previous.items.length) return { items: page.items, older: page.olderCursor, gaps: [] };
  const last = previous.items.at(-1)!.cursor, first = page.items[0]?.cursor;
  const gap = first !== undefined && first > last && page.olderCursor !== null ? { before: page.olderCursor, after: last } : undefined;
  return { ...previous, items: merge(previous.items, page.items), gaps: gap ? [...previous.gaps, gap] : previous.gaps };
}
export function mergeEarlierThread(previous: ThreadPages, page: TaskThreadPage, gap?: ThreadGap): ThreadPages {
  if (!gap) return { ...previous, items: merge(previous.items, page.items), older: page.olderCursor };
  const continuing = page.olderCursor !== null && (page.items[0]?.cursor ?? 0) > gap.after;
  return { ...previous, items: merge(previous.items, page.items), gaps: previous.gaps.flatMap(item => item.before !== gap.before ? [item] : continuing ? [{ ...gap, before: page.olderCursor! }] : []) };
}
