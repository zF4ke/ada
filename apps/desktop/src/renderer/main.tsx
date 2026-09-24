import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { maxTextLength, type DesktopBridge, type DesktopState } from '../../../../packages/protocol/src/index.ts';
import './style.css';
import { useContentSize } from './use-content-size.ts';

declare global { interface Window { ada: DesktopBridge } }

function App() {
  const [state, setState] = useState<DesktopState>();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submissionInFlight = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useContentSize(root, field, draft);
  const draftVersion = useRef(0);
  const follow = useRef(true);
  const ready = state !== undefined;
  useEffect(() => { if (ready) field.current?.focus(); }, [ready]);
  useEffect(() => {
    let alive = true;
    let initialized = false;
    let receivedEvent = false;
    const receive = (next: DesktopState) => {
      if (!alive) return;
      setState(next);
      if (!initialized) { initialized = true; setDraft(next.local.draft); }
    };
    const unsubscribe = window.ada.subscribe(next => { receivedEvent = true; receive(next); });
    void window.ada.state().then(initial => { if (!receivedEvent) receive(initial); }).catch(() => setError('Could not load your conversation. Reopen Ada to try again.'));
    return () => { alive = false; unsubscribe(); };
  }, []);
  const count = (state?.snapshot.messages.length ?? 0) + (state?.local.outbox.length ?? 0);
  useEffect(() => { if (follow.current) scroll.current?.scrollTo({ top: scroll.current.scrollHeight }); }, [count]);
  async function saveDraft(content: string) {
    setDraft(content); setSaving(true); setError(undefined);
    const revision = ++draftVersion.current;
    try { await window.ada.saveDraft(content); }
    catch { if (revision === draftVersion.current) setError('Could not save this draft. Keep this window open and try again.'); }
    finally { if (revision === draftVersion.current) setSaving(false); }
  }
  async function submit() {
    if (!draft.trim() || submissionInFlight.current) return;
    submissionInFlight.current = true;
    const content = draft;
    setSubmitting(true); setError(undefined);
    try {
      await window.ada.submit(content);
      setDraft(current => current === content ? '' : current);
      follow.current = true;
    } catch { setError('Could not save your input. Your text is still here.'); }
    finally { submissionInFlight.current = false; setSubmitting(false); field.current?.focus(); }
  }
  return <main className="workspace" ref={root}>
    <header className="compose-area">
      <div className="drag-strip" aria-hidden="true" />
      <form className="composer" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label className="sr-only" htmlFor="input">Message</label>
        <textarea id="input" ref={field} value={draft} maxLength={maxTextLength} placeholder="Message Ada…" rows={1} autoFocus
          disabled={!state} onChange={event => void saveDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
            if (event.key === 'Escape') void window.ada.hide();
          }} />
        <div className="composer-actions">
          <span className="sr-only" role="status">{error ? 'Draft not saved' : saving ? 'Saving draft…' : draft ? 'Draft saved' : ''}</span>
          <button className="icon-button save-button" aria-label="Save message" title="Save message" type="submit" disabled={!draft.trim() || submitting || !state}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6" /></svg>
          </button>
          <span className="control-divider" />
          <button className="icon-button dismiss" type="button" title="Hide Ada" aria-label="Hide Ada" onClick={() => void window.ada.hide()}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" /></svg>
          </button>
        </div>
      </form>
      {state?.connection === 'disconnected' && <div className="connection-note" role="status"><span>{state.error}</span><button onClick={() => void window.ada.retry()}>Retry</button></div>}
      {error && <p className="error" role="alert">{error}</p>}
    </header>
    <div className="conversation" ref={scroll} onScroll={() => {
      const view = scroll.current; if (view) follow.current = view.scrollHeight - view.scrollTop - view.clientHeight < 50;
    }}>
      <ol className="messages" aria-label="Conversation">
        {state?.snapshot.messages.map(message => <li className="message" key={message.commandId}>
          <p>{message.content}</p>
          <span className="receipt" title="Saved"><span className="sr-only">Saved</span>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7" /></svg>
            <time dateTime={message.receivedAt}>{new Date(message.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
          </span>
        </li>)}
        {state?.local.outbox.filter(entry => !state.snapshot.messages.some(message => message.commandId === entry.command.commandId)).map(entry => <li className="message pending" key={entry.command.commandId}>
          <p>{entry.command.content}</p><span className="receipt">{entry.error ?? 'Waiting to send'}</span>
        </li>)}
      </ol>
    </div>
  </main>;
}
createRoot(document.getElementById('root')!).render(<App />);
