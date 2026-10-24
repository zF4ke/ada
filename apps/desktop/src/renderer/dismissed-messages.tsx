import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { mergeConversationPage, type Snapshot } from '../../../../packages/protocol/src/index.ts';
import { ScrollLoader } from './scroll-loader.tsx';
import { Conversation } from './conversation.tsx';
import { SearchInput } from './design-system/search-input.tsx';
import { Icon } from './design-system/components.tsx';
import { hasConversationMessages } from '../../../../packages/protocol/src/conversation-visibility.ts';

export function DismissedMessages({ dismissed, dismissedTaskAnswers, revision, epoch, onInspect }: { dismissed: Set<string>; dismissedTaskAnswers: Set<string>; revision: string; epoch: number; onInspect(id: string): void }) {
  const [page, setPage] = useState<Snapshot>(), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState(20), [total, setTotal] = useState(0);
  const startAtLatest = useRef(true);
  const request = useRef(0), fetching = useRef(false), container = useRef<HTMLElement>(null);
  const anchor = useRef<{ element: HTMLElement; top: number } | undefined>(undefined);
  useLayoutEffect(() => {
    if (page && startAtLatest.current && container.current) {
      container.current.scrollTop = container.current.scrollHeight;
      startAtLatest.current = false;
    }
    if (anchor.current?.element.isConnected) {
      const retained = anchor.current;
      let view = container.current;
      while (view && !/(auto|scroll)/.test(getComputedStyle(view).overflowY)) view = view.parentElement;
      if (view) view.scrollTop += retained.element.getBoundingClientRect().top - retained.top;
    }
    anchor.current = undefined;
  }, [page, shown]);
  const identities = JSON.stringify([[...dismissed], [...dismissedTaskAnswers]]);
  useEffect(() => {
    const version = ++request.current; fetching.current = false;
    startAtLatest.current = true; anchor.current = undefined; setShown(20); setTotal(0);
    setBusy(true); setPage(undefined); setError(undefined);
    const timer = setTimeout(() => {
      void window.ada.dismissedConversation(undefined, query.trim()).then(next => { if (request.current === version) setPage(next); })
        .catch(() => { if (request.current === version) setError('Could not load dismissed messages.'); }).finally(() => { if (request.current === version) setBusy(false); });
    }, query ? 200 : 0);
    return () => { clearTimeout(timer); request.current++; };
  }, [identities, revision, epoch, query]);
  async function older() {
    if (!page || fetching.current) return;
    function rememberPosition() {
      const bounds = container.current?.getBoundingClientRect();
      const visible = bounds && [...container.current!.querySelectorAll<HTMLElement>('[data-command-id],.ada-response[data-task-id]')].find(element => element.getBoundingClientRect().bottom > bounds.top);
      if (visible) anchor.current = { element: visible, top: visible.getBoundingClientRect().top };
    }
    if (shown < total) { rememberPosition(); setShown(value => value + 20); return; }
    if (!page.history?.olderCursor) return;
    fetching.current = true; setError(undefined);
    const version = request.current;
    setBusy(true);
    try {
      const next = await window.ada.dismissedConversation(page.history.olderCursor, query.trim());
      if (request.current !== version) return;
      rememberPosition(); setShown(value => value + 20);
      setPage(prior => {
        if (!prior) return next;
        const merged = mergeConversationPage(prior, next), inputs = new Set(merged.messages.map(message => message.commandId));
        const replies = new Set(merged.handling?.flatMap(handling => handling.taskReplies?.map(reply => reply.taskId) ?? []));
        const tasks = [...new Map([...(prior.tasks ?? []), ...(next.tasks ?? [])].map(task => [task.id, task])).values()]
          .filter(task => task.sourceCommandId ? inputs.has(task.sourceCommandId) : dismissedTaskAnswers.has(task.id) || replies.has(task.id));
        return { ...merged, tasks };
      });
      setError(undefined);
    } catch { if (request.current === version) setError('Could not load earlier dismissed messages.'); }
    finally { if (request.current === version) { fetching.current = false; setBusy(false); } }
  }
  return <section ref={container} className="dismissed-panel dismissed-panel-content" aria-label="Dismissed messages"><div className="dismissed-history-heading"><h2>Dismissed messages</h2>
    <div className="dismissed-search"><Icon name="search" /><SearchInput aria-label="Search dismissed messages" placeholder="Search dismissed messages" maxLength={500} value={query} onValueChange={setQuery} /></div></div>
    {error && <p className="dismissed-empty" role="alert">{error}</p>}
    {busy && !page && <p className="dismissed-empty" role="status">Loading messages…</p>}
    {page && !hasConversationMessages(page, dismissed, dismissedTaskAnswers, true) && <p className="dismissed-empty">{query.trim() ? 'No matching messages.' : 'No dismissed messages.'}</p>}
    <ScrollLoader cursor={shown < total ? `visible/${shown}` : page?.history?.olderCursor} busy={busy} error={error} load={older} label="Loading earlier dismissed messages..." />
    {page && <ol className="messages"><Conversation snapshot={page} dismissed={dismissed} dismissedTaskAnswers={dismissedTaskAnswers} history onInspect={onInspect} visibleLimit={shown} onTotal={setTotal} connectionEpoch={epoch}
      onRestoreTaskAnswer={id => { void window.ada.restoreTaskAnswer(id).catch(() => setError('Could not restore this answer.')); }}
      onRestore={id => { void window.ada.restoreInput(id).catch(() => setError('Could not restore this message.')); }} /></ol>}
  </section>;
}
