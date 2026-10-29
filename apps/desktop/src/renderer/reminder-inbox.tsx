import { AnimatePresence } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import type { ReminderPage } from '../../../../packages/protocol/src/schedules.ts';
import { DismissibleItem } from './design-system/dismissible-item.tsx';
import { IconButton, InlineNotice, TextButton } from './design-system/components.tsx';
import { ScrollLoader } from './scroll-loader.tsx';
import { Markdown } from './markdown.tsx';
import './reminder-inbox.css';

export function useReminderInbox(ready: boolean, connectionEpoch: number) {
  const [page, setPage] = useState<ReminderPage>({ items: [], nextCursor: null });
  const [loading, setLoading] = useState(false), [dismissing, setDismissing] = useState(false), [error, setError] = useState<string>();
  const generation = useRef(0), depth = useRef(1), acknowledged = useRef(new Set<string>()), fetching = useRef(false), failures = useRef(0);
  useEffect(() => {
    generation.current++; depth.current = 1; acknowledged.current.clear(); fetching.current = false;
    setPage({ items: [], nextCursor: null }); setLoading(false); setDismissing(false); setError(undefined);
    return () => { generation.current++; };
  }, [connectionEpoch]);
  async function refresh() {
    if (!ready || fetching.current) return;
    const current = generation.current, requested = depth.current; fetching.current = true;
    try {
      const pages: ReminderPage[] = []; let before: number | undefined;
      for (let index = 0; index < requested; index++) {
        const next = await window.ada.recentReminders(before);
        if (current !== generation.current) return;
        pages.push(next); if (next.nextCursor === null) break; before = next.nextCursor;
      }
      const nextCursor = pages.at(-1)!.nextCursor;
      setPage({ items: [...new Map(pages.reverse().flatMap(value => value.items).map(item => [item.id, item])).values()].filter(item => !acknowledged.current.has(item.id)), nextCursor }); setError(undefined); failures.current = 0;
      // Polling retries every two seconds. A brief reconnect is not worth an error; three misses in a row are.
    } catch { if (current === generation.current && ++failures.current >= 3) setError('Reminders could not load. Ada keeps trying.'); }
    finally { if (current === generation.current) { fetching.current = false; setLoading(false); } }
  }
  useEffect(() => {
    if (!ready) return;
    let closed = false, timer: ReturnType<typeof setTimeout>;
    const poll = async () => { await refresh(); if (!closed) timer = setTimeout(() => void poll(), 2000); };
    void poll(); return () => { closed = true; clearTimeout(timer); };
  }, [ready, connectionEpoch]);
  async function more() {
    if (page.nextCursor === null || fetching.current || !ready) return;
    depth.current++;
    setLoading(true); await refresh();
  }
  async function dismiss(ids = page.items.map(item => item.id)) {
    if (!ready || dismissing) return;
    const current = generation.current; setDismissing(true); setError(undefined);
    try {
      // Capture only the rows present when the owner invokes dismissal.
      for (const id of [...new Set(ids)]) {
        if (current !== generation.current) return;
        await window.ada.acknowledgeReminder(id);
        if (current !== generation.current) return;
        acknowledged.current.add(id);
        setPage(value => ({ ...value, items: value.items.filter(item => item.id !== id) }));
      }
    } catch { if (current === generation.current) setError('The reminder could not be dismissed. Try again.'); }
    finally { if (current === generation.current) setDismissing(false); }
  }
  return { page, loading, dismissing, error, more, dismiss, refresh };
}

export function ReminderInbox({ inbox }: { inbox: ReturnType<typeof useReminderInbox> }) {
  return <>
    {inbox.page.nextCursor !== null && <li><ScrollLoader cursor={inbox.page.nextCursor} busy={inbox.loading} error={inbox.error} load={inbox.more} label="Loading earlier reminders..." /></li>}
    <AnimatePresence initial={false}>{inbox.page.items.map(reminder => <DismissibleItem className="ada-response reminder-message" key={reminder.id} data-reminder-id={reminder.id}>
      <div className="task-answer-heading"><span className="response-author">Ada reminder</span><time className="receipt reminder-time" dateTime={reminder.dueAt} title={new Date(reminder.dueAt).toLocaleString()}>{new Date(reminder.dueAt).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</time><span className="message-actions">
        <IconButton icon="archive" label="Dismiss reminder" disabled={inbox.dismissing} onClick={() => void inbox.dismiss([reminder.id])} />
      </span></div><Markdown text={reminder.text} />
    </DismissibleItem>)}</AnimatePresence>
    {inbox.error && <li className="reminder-load-notice"><InlineNotice tone="warning">{inbox.error}<TextButton onClick={() => void inbox.refresh()}>Retry</TextButton></InlineNotice></li>}
  </>;
}
