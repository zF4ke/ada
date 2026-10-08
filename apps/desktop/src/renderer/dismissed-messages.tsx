import { useEffect, useState } from 'react';
import { mergeConversationPage, type Snapshot } from '../../../../packages/protocol/src/index.ts';
import { Conversation } from './conversation.tsx';
import { Icon } from './design-system/components.tsx';

export function DismissedMessages({ dismissed, revision, epoch, onInspect }: { dismissed: Set<string>; revision: string; epoch: number; onInspect(id: string): void }) {
  const [page, setPage] = useState<Snapshot>(), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const identities = [...dismissed].join('/');
  useEffect(() => {
    let alive = true;
    setBusy(true);
    void window.ada.dismissedConversation().then(next => { if (alive) { setPage(next); setError(undefined); } })
      .catch(() => { if (alive) setError('Could not load dismissed messages.'); }).finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [identities, revision, epoch]);
  async function older() {
    if (!page?.history?.olderCursor) return;
    setBusy(true);
    try {
      const next = await window.ada.dismissedConversation(page.history.olderCursor);
      setPage(prior => prior ? mergeConversationPage(prior, next) : next);
      setError(undefined);
    } catch { setError('Could not load earlier dismissed messages.'); }
    finally { setBusy(false); }
  }
  return <section className="dismissed-panel dismissed-panel-content" aria-label="Dismissed messages"><h2>Dismissed messages</h2>
    {error && <p className="dismissed-empty" role="alert">{error}</p>}
    {busy && !page && <p className="dismissed-empty" role="status">Loading messages…</p>}
    {page && !page.messages.length && <p className="dismissed-empty">No dismissed messages.</p>}
    {page?.history?.olderCursor && <button className="text-button history-load" disabled={busy} onClick={() => void older()}><Icon name="history" />Earlier dismissed messages</button>}
    {page && <ol className="messages"><Conversation snapshot={page} dismissed={dismissed} history onInspect={onInspect}
      onRestore={id => { void window.ada.restoreInput(id).catch(() => setError('Could not restore this message.')); }} /></ol>}
  </section>;
}
