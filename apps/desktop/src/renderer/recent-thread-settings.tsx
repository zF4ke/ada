import { useEffect, useRef, useState } from 'react';
import type { LocalThread, ThreadHistoryPage } from '../../../../packages/protocol/src/thread-history.ts';
import { InlineNotice, TextButton } from './design-system/components.tsx';
import './recent-thread-settings.css';

const identity = (thread: LocalThread) => `${thread.provider}:${thread.id}`;
const providerName = (thread: LocalThread) => thread.provider === 't3code' ? 'T3 Code' : 'Codex';

export function RecentThreadSettings() {
  const [threads, setThreads] = useState<LocalThread[]>(), [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [status, setStatus] = useState(''), [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<ThreadHistoryPage>();
  const cancel = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; cancel.current = true; }; }, []);
  async function review() {
    setBusy(true); setError(''); setStatus('Reading recent conversations');
    const result = await Promise.allSettled([window.ada.recentThreads('t3code'), window.ada.recentThreads('codex')]);
    if (!alive.current) return;
    const available = result.flatMap(item => item.status === 'fulfilled' ? item.value.threads : []);
    const nativeIds = new Set(available.filter(thread => thread.provider === 't3code').map(thread => thread.nativeThreadId).filter(Boolean));
    const unique = available.filter(thread => thread.provider !== 'codex' || !nativeIds.has(thread.id));
    unique.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    setThreads(unique); setSelected(unique.map(identity)); setPreview(undefined);
    setError(result.flatMap((item, index) => item.status === 'rejected' ? [`${index === 0 ? 'T3 Code' : 'Codex'}: ${item.reason instanceof Error ? item.reason.message : 'History unavailable'}`] : []).join(' '));
    setStatus(unique.length ? `${unique.length} recent conversations` : 'No conversations from the last 7 days'); setBusy(false);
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
        let cursor: number | null = 0;
        while (cursor !== null && !cancel.current) {
          if (alive.current) setStatus(`Importing ${providerName(thread)}: ${thread.title}`);
          const page = await window.ada.importThread({ provider: thread.provider, id: thread.id, cursor });
          imported += page.imported; unchanged += page.unchanged; cursor = page.nextCursor;
        }
        if (cancel.current) break;
      }
      if (alive.current) setStatus(`${cancel.current ? 'Stopped. ' : ''}${imported} messages imported${unchanged ? `, ${unchanged} already current` : ''}.`);
    } catch (cause) {
      if (alive.current) { setError(cause instanceof Error ? cause.message : 'Import stopped. Retry to continue from saved messages.'); setStatus(`${imported} messages saved. Repeating the import skips unchanged messages.`); }
    } finally { if (alive.current) { setBusy(false); setImporting(false); } }
  }
  return <section className="provider-connection recent-thread-settings" aria-label="Recent conversations">
    <div className="provider-heading"><h4>Recent conversations</h4></div>
    <p className="setting-detail">Bring the last 7 days from T3 Code and Codex into Ada's memory. Who said what stays attached to each message.</p>
    <div className="thread-import-actions">
      <TextButton icon="history" disabled={busy} onClick={() => void review()}>{threads ? 'Refresh conversations' : 'Review conversations'}</TextButton>
      {threads && <TextButton disabled={busy || !selected.length} onClick={() => void ingest()}>Import selected{selected.length ? ` (${selected.length})` : ''}</TextButton>}
      {importing && <TextButton onClick={() => { cancel.current = true; }}>Stop import</TextButton>}
    </div>
    {threads && threads.length > 0 && <><div className="thread-import-actions"><TextButton disabled={busy} onClick={() => setSelected(threads.map(identity))}>Select all</TextButton><TextButton disabled={busy || !selected.length} onClick={() => setSelected([])}>Clear selection</TextButton></div><div className="recent-thread-list" aria-label="Choose conversations">{threads.map(thread => <div className="recent-thread-row" key={identity(thread)}>
      <label><input type="checkbox" checked={selected.includes(identity(thread))} disabled={busy} onChange={event => setSelected(values => event.target.checked ? [...values, identity(thread)] : values.filter(value => value !== identity(thread)))} />
        <span><span className="recent-thread-title">{thread.title}</span><small>{providerName(thread)}{thread.project ? ` / ${thread.project.split(/[\\/]/).filter(Boolean).at(-1)}` : ''}</small></span></label>
      <TextButton disabled={busy} onClick={() => void inspect(thread)}>Preview</TextButton>
    </div>)}</div></>}
    {preview && <div className="recent-thread-preview" aria-label="Conversation preview"><div className="thread-import-actions"><strong>{preview.thread.title}</strong><TextButton onClick={() => setPreview(undefined)}>Close preview</TextButton></div>
      {preview.records.slice(0, 3).map(record => <p key={record.id}><strong>{record.author.endsWith(':user') ? 'You' : 'Assistant'}</strong>{record.text.split('\n\n').slice(1).join('\n\n').slice(0, 1200)}</p>)}
      <p className="setting-detail">Preview shows the first messages. Import keeps full message text and skips unchanged copies.</p>
    </div>}
    {status && <p className="setting-detail" role="status">{status}</p>}
    {error && <InlineNotice tone="warning">{error}</InlineNotice>}
  </section>;
}
