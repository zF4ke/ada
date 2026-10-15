import { useEffect, useRef, useState } from 'react';
import { mergeConversationPage, type Snapshot } from '../../../../packages/protocol/src/index.ts';
import { Conversation } from './conversation.tsx';
import { SearchInput } from './design-system/search-input.tsx';
import { Icon } from './design-system/components.tsx';

export function DismissedMessages({ dismissed, revision, epoch, onInspect }: { dismissed: Set<string>; revision: string; epoch: number; onInspect(id: string): void }) {
  const [page, setPage] = useState<Snapshot>(), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const request = useRef(0);
  const identities = [...dismissed].join('/');
  useEffect(() => {
    const version = ++request.current;
    setBusy(true); setPage(undefined); setError(undefined);
    const timer = setTimeout(() => {
      void window.ada.dismissedConversation(undefined, query.trim()).then(next => { if (request.current === version) setPage(next); })
        .catch(() => { if (request.current === version) setError('Could not load dismissed messages.'); }).finally(() => { if (request.current === version) setBusy(false); });
    }, query ? 200 : 0);
    return () => { clearTimeout(timer); request.current++; };
  }, [identities, revision, epoch, query]);
  async function older() {
    if (!page?.history?.olderCursor) return;
    const version = request.current;
    setBusy(true);
    try {
      const next = await window.ada.dismissedConversation(page.history.olderCursor, query.trim());
      if (request.current !== version) return;
      setPage(prior => prior ? mergeConversationPage(prior, next) : next);
      setError(undefined);
    } catch { if (request.current === version) setError('Could not load earlier dismissed messages.'); }
    finally { if (request.current === version) setBusy(false); }
  }
  return <section className="dismissed-panel dismissed-panel-content" aria-label="Dismissed messages"><h2>Dismissed messages</h2>
    <div className="dismissed-search"><Icon name="search" /><SearchInput aria-label="Search dismissed messages" placeholder="Search dismissed messages" maxLength={500} value={query} onValueChange={setQuery} /></div>
    {error && <p className="dismissed-empty" role="alert">{error}</p>}
    {busy && !page && <p className="dismissed-empty" role="status">Loading messages…</p>}
    {page && !page.messages.length && <p className="dismissed-empty">{query.trim() ? 'No matching messages.' : 'No dismissed messages.'}</p>}
    {page?.history?.olderCursor && <button className="text-button history-load" disabled={busy} onClick={() => void older()}><Icon name="history" />Earlier dismissed messages</button>}
    {page && <ol className="messages"><Conversation snapshot={page} dismissed={dismissed} history onInspect={onInspect}
      onRestore={id => { void window.ada.restoreInput(id).catch(() => setError('Could not restore this message.')); }} /></ol>}
  </section>;
}
