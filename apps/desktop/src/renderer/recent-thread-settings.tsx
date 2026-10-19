import { useEffect, useRef, useState } from 'react';
import type { LocalThread, ThreadHistoryPage, ThreadHistoryProvider } from '../../../../packages/protocol/src/thread-history.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { threadIdentity as identity, uniqueThreadResults, searchThreadExcerpts, continuedThreadSelection } from './recent-thread-results.ts';
import './recent-thread-settings.css';

const providers: ThreadHistoryProvider[] = ['t3code', 'codex'];
const providerName = (thread: LocalThread) => thread.provider === 't3code' ? 'T3 Code' : 'Codex';
const messagesLabel = (count: number) => `${count} message${count === 1 ? '' : 's'}`;
const conversationsLabel = (count: number) => `${count} conversation${count === 1 ? '' : 's'}`;
type Scan = { mode: 'list' | 'search'; query: string; allHistory: boolean; cursors: Partial<Record<ThreadHistoryProvider, string | null>>; scanned: number; skipped: number; unavailable: ThreadHistoryProvider[] };

export function RecentThreadSettings() {
  const [threads, setThreads] = useState<LocalThread[]>(), [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(''), [error, setError] = useState('');
  const [query, setQuery] = useState(''), [allHistory, setAllHistory] = useState(false), [scan, setScan] = useState<Scan>();
  const [excerpts, setExcerpts] = useState<Record<string, string>>({}), [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<ThreadHistoryPage>();
  const previewElement = useRef<HTMLElement>(null);
  useEffect(() => { if (preview) previewElement.current?.scrollIntoView({ block: 'start', behavior: 'instant' }); }, [preview]);
  const cancel = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; cancel.current = true; }; }, []);
  const hasMore = scan && Object.values(scan.cursors).some(Boolean);
  function reset() { setThreads(undefined); setSelected([]); setScan(undefined); setExcerpts({}); setStatus(''); setPreview(undefined); }
  async function review(more = false) {
    const mode = query.trim() ? 'search' : 'list', previous = more ? scan : undefined;
    const request: Scan = previous ?? { mode, query: query.trim(), allHistory, cursors: {}, scanned: 0, skipped: 0, unavailable: [] };
    const active = providers.filter(provider => !previous || previous.cursors[provider]);
    setBusy(true); setError(''); setStatus(request.mode === 'search' ? 'Searching saved messages' : 'Reading conversations');
    const result = await Promise.allSettled(active.map(async provider => {
      const cursor = request.cursors[provider] ?? undefined;
      if (request.mode === 'search') return { provider, search: await window.ada.searchThreads({ provider, query: request.query, allHistory: request.allHistory, cursor }) };
      return { provider, list: await window.ada.recentThreads(provider, cursor, { allHistory: request.allHistory }) };
    }));
    if (!alive.current) return;
    const next: Scan = { ...request, cursors: { ...request.cursors }, unavailable: [...request.unavailable] }, found: LocalThread[] = more ? [...threads ?? []] : [];
    const snippets = more ? { ...excerpts } : {};
    result.forEach((item, index) => {
      if (item.status !== 'fulfilled') { next.cursors[active[index]!] = null; next.unavailable.push(active[index]!); return; }
      const { provider, list, search } = item.value;
      next.cursors[provider] = (list ?? search)!.nextCursor;
      found.push(...(list?.threads ?? search!.matches.map(match => match.thread)));
      if (search) { Object.assign(snippets, searchThreadExcerpts(search.matches)); next.scanned += search.coverage.scannedRows; next.skipped += search.coverage.skippedMessages; }
    });
    const unique = uniqueThreadResults(found), moreAvailable = Object.values(next.cursors).some(Boolean);
    const partial = next.unavailable.length > 0;
    setThreads(unique); setSelected(more ? continuedThreadSelection(threads ?? [], selected, unique) : unique.map(identity)); setPreview(undefined); setExcerpts(snippets); setScan(next);
    setError(result.flatMap((item, index) => item.status === 'rejected' ? [`${active[index] === 't3code' ? 'T3 Code' : 'Codex'}: ${item.reason instanceof Error ? item.reason.message : 'History unavailable'}`] : []).join(' ') ||
      (partial ? `${next.unavailable.map(provider => provider === 't3code' ? 'T3 Code' : 'Codex').join(', ')} history is unavailable. Review again to retry.` : ''));
    setStatus(request.mode === 'search' ? `${conversationsLabel(unique.length)} found. Checked ${next.scanned} saved records.${moreAvailable ? ' More messages remain.' : partial ? ' Available history searched. Some history is unavailable.' : ' Search finished.'}${next.skipped ? ` ${next.skipped} messages could not be read.` : ''}`
      : `${conversationsLabel(unique.length)}${moreAvailable ? ', more available' : ''}${request.allHistory ? ' across all history' : ' from the last 30 days'}.`);
    setBusy(false);
  }
  async function inspect(thread: LocalThread) {
    setBusy(true); setError('');
    try { const page = await window.ada.previewThread({ provider: thread.provider, id: thread.id }); if (alive.current) setPreview(page); }
    catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : 'Could not preview this conversation.'); }
    finally { if (alive.current) setBusy(false); }
  }
  async function ingest() {
    cancel.current = false; setBusy(true); setImporting(true); setError(''); let imported = 0, unchanged = 0;
    try {
      for (const thread of threads?.filter(item => selected.includes(identity(item))) ?? []) {
        let cursor: number | null = 0, source = thread;
        while (cursor !== null && !cancel.current) {
          if (alive.current) setStatus(`Importing ${providerName(thread)}: ${thread.title}`);
          const page = await window.ada.importThread({ provider: source.provider, id: source.id, cursor });
          if (alive.current && page.thread.overlapCheck === 'unavailable') setError('Codex messages were imported, but T3 Code was unavailable for checking overlapping copies.');
          imported += page.imported; unchanged += page.unchanged; cursor = page.nextCursor; source = page.thread;
        }
        if (cancel.current) break;
      }
      if (alive.current) setStatus(`${cancel.current ? 'Stopped. ' : ''}${messagesLabel(imported)} imported${unchanged ? `, ${unchanged} already current` : ''}.`);
    } catch (cause) {
      if (alive.current) { setError(cause instanceof Error ? cause.message : 'Import stopped. Retry to continue from saved messages.'); setStatus(`${messagesLabel(imported)} saved. Repeating the import skips unchanged messages.`); }
    } finally { if (alive.current) { setBusy(false); setImporting(false); } }
  }
  return <section className="provider-connection recent-thread-settings" aria-label="Recent conversations">
    <div className="provider-heading"><h4 className="settings-section-title"><Icon name="history" />Conversation history</h4></div>
    <p className="setting-detail">Find earlier discussions in T3 Code and Codex. Import useful conversations into Ada's memory.</p>
    <form className="thread-history-search" onSubmit={event => { event.preventDefault(); void review(); }}>
      <input aria-label="Search conversation messages" placeholder="Search a topic in saved messages" value={query} disabled={busy} maxLength={256} onChange={event => { setQuery(event.target.value); reset(); }} />
      <TextButton type="submit" icon={query.trim() ? 'search' : 'history'} disabled={busy}>{query.trim() ? 'Search' : 'Review conversations'}</TextButton>
    </form>
    <label className="thread-history-range"><input type="checkbox" role="switch" className="ui-switch" checked={allHistory} disabled={busy} onChange={event => { setAllHistory(event.target.checked); reset(); }} />Include conversations older than 30 days</label>
    {threads && <div className="thread-import-actions">
      <TextButton disabled={busy || !selected.length} onClick={() => void ingest()}>Import selected{selected.length ? ` (${selected.length})` : ''}</TextButton>
      <TextButton disabled={busy || !threads.length} onClick={() => setSelected(threads.map(identity))}>Select shown</TextButton>
      <TextButton disabled={busy || !selected.length} onClick={() => setSelected([])}>Clear selection</TextButton>
      {importing && <TextButton onClick={() => { cancel.current = true; }}>Stop import</TextButton>}
    </div>}
    {threads && threads.length > 0 && <div className="recent-thread-list" role="group" aria-label="Choose conversations">{threads.map(thread => <div className="recent-thread-row" key={identity(thread)}>
      <label><input type="checkbox" role="switch" className="ui-switch" checked={selected.includes(identity(thread))} disabled={busy} onChange={event => setSelected(values => event.target.checked ? [...values, identity(thread)] : values.filter(value => value !== identity(thread)))} />
        <span><span className="recent-thread-title">{thread.title}</span><small>{providerName(thread)}{thread.project ? ` in ${thread.project.split(/[\\/]/).filter(Boolean).at(-1)}` : ''}{thread.archived ? ', archived' : ''}</small>
          {excerpts[identity(thread)] && <span className="thread-history-excerpt">{excerpts[identity(thread)]}</span>}</span></label>
      <TextButton disabled={busy} onClick={() => void inspect(thread)}>Preview</TextButton>
    </div>)}</div>}
    {hasMore && <div className="thread-import-actions"><TextButton disabled={busy} onClick={() => void review(true)}>{scan.mode === 'search' ? 'Search more messages' : 'Show more conversations'}</TextButton></div>}
    {preview && <section ref={previewElement} className="recent-thread-preview" aria-label="Conversation preview"><div className="thread-import-actions"><strong>{preview.thread.title}</strong><TextButton onClick={() => setPreview(undefined)}>Close preview</TextButton></div>
      {preview.records.slice(0, 3).map(record => <p key={record.id}><strong>{record.author.endsWith(':user') ? 'You' : 'Assistant'}</strong>{record.text.split('\n\n').slice(1).join('\n\n').slice(0, 1200)}</p>)}
      <p className="setting-detail">Preview shows the first messages. Import keeps full message text and skips unchanged copies.</p>
    </section>}
    {status && <p className="setting-detail" role="status">{status}</p>}
    {error && <InlineNotice tone="warning">{error}</InlineNotice>}
  </section>;
}
