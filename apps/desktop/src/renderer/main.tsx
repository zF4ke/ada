import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { maxTextLength, type DesktopBridge, type DesktopState } from '../../../../packages/protocol/src/index.ts';
import './style.css';

declare global { interface Window { ada: DesktopBridge } }

function App() {
  const [state, setState] = useState<DesktopState>();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submissionInFlight = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const draftVersion = useRef(0);
  const follow = useRef(true);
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
  return <main className="workspace">
    <header className="titlebar">
      <div className="identity"><span className="mark" aria-hidden="true">a</span><span>Ada</span></div>
      <button className="icon-button dismiss" title="Hide Ada" aria-label="Hide Ada" onClick={() => void window.ada.hide()}>×</button>
    </header>
    <div className="conversation" ref={scroll} onScroll={() => {
      const view = scroll.current; if (view) follow.current = view.scrollHeight - view.scrollTop - view.clientHeight < 50;
    }}>
      {count === 0 ? <section className="empty"><h1>What’s on your mind?</h1></section> :
        <ol className="messages" aria-label="Conversation">
          {state?.snapshot.messages.map(message => <li className="message" key={message.commandId}>
            <p>{message.content}</p><span className="receipt">Saved <time dateTime={message.receivedAt}>{new Date(message.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></span>
          </li>)}
          {state?.local.outbox.filter(entry => !state.snapshot.messages.some(message => message.commandId === entry.command.commandId)).map(entry => <li className="message pending" key={entry.command.commandId}>
            <p>{entry.command.content}</p><span className="receipt">{entry.error ?? 'Waiting to send'}</span>
          </li>)}
        </ol>}
    </div>
    <footer className="compose-area">
      {state?.connection === 'disconnected' && <div className="connection-note" role="status"><span>{state.error}</span><button onClick={() => void window.ada.retry()}>Retry</button></div>}
      {error && <p className="error" role="alert">{error}</p>}
      <form className="composer" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label className="sr-only" htmlFor="input">Message</label>
        <textarea id="input" ref={field} value={draft} maxLength={maxTextLength} placeholder="A thought, a note, a place to begin…" rows={3}
          disabled={!state} onChange={event => void saveDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
            if (event.key === 'Escape') void window.ada.hide();
          }} />
        <div className="composer-actions"><span className="draft-status" role="status">{error ? 'Draft not saved' : saving ? 'Saving draft…' : draft ? 'Draft saved' : 'Shift + Enter for a new line'}</span><button className="save-button" type="submit" disabled={!draft.trim() || submitting || !state}>Save <span aria-hidden="true">↵</span></button></div>
      </form>
      <div className="footnote"><span className={`connection-dot ${state?.connection ?? 'connecting'}`} aria-hidden="true"/><span>{state?.connection === 'connected' ? 'Messages are saved. Replies aren’t connected yet.' : state?.connection === 'disconnected' ? 'Offline' : 'Connecting…'}</span></div>
    </footer>
  </main>;
}
createRoot(document.getElementById('root')!).render(<App />);
