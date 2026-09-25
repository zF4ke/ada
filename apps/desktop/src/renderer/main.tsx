import { useScreenSharing } from './screen-sharing.tsx';
import { Costs } from './costs.tsx';
import { Recovery } from './recovery.tsx';
import { Toolkit } from './toolkit.tsx';
import { PinnedApplication } from './pinned.tsx';
import { Memory } from './memory.tsx';
import { ArtifactWindow } from './artifact.tsx';
import { NavigationRail } from './navigation.tsx';
import type { Destination } from '../../../../packages/protocol/src/navigation.ts';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { createRoot } from 'react-dom/client';
import { maxTextLength, type DesktopBridge, type DesktopState } from '../../../../packages/protocol/src/index.ts';
import './style.css';
import { useContentSize } from './use-content-size.ts';
import { Icon, IconButton, InlineNotice, MessageRow } from './design-system/components.tsx';
import { ModelPicker } from './models.tsx';
import { Tasks } from './tasks.tsx';
import { Conversation } from './conversation.tsx';
import { KnowledgeInspector } from './knowledge.tsx';
import { Panel } from './design-system/panel.tsx';

declare global { interface Window { ada: DesktopBridge } }

function App() {
  const [state, setState] = useState<DesktopState>();
  const screenSharing = useScreenSharing(state?.connection === 'connected');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [destination, setDestination] = useState<Destination>('conversation');
  const [closeModels, setCloseModels] = useState(0);
  function navigate(next: Destination) {
    void window.ada.navigate(next).catch(() => setError('Could not switch views. Try again.'));
  }
  useEffect(() => {
    let alive = true, revision = -1;
    const receive = (next: import('../../../../packages/protocol/src/navigation.ts').NavigationState) => {
      if (!alive || next.revision < revision) return;
      revision = next.revision;
      setDestination(next.destination); setCloseModels(value => value + 1); setInspected(undefined); setHistoryOpen(false);
    };
    const unsubscribe = window.ada.onNavigation(receive);
    void window.ada.navigation().then(receive).catch(() => setError('Navigation is unavailable.'));
    return () => { alive = false; unsubscribe(); };
  }, []);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyShown, setHistoryShown] = useState(false);
  const historyTrigger = useRef<HTMLButtonElement>(null);
  const [inspected, setInspected] = useState<string>();
  const [inspectionOpen, setInspectionOpen] = useState(false);
  const inspectionTrigger = useRef<HTMLElement | null>(null);
  const submissionInFlight = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  function inspect(id: string) { inspectionTrigger.current = document.activeElement as HTMLElement | null; setInspected(id); setInspectionOpen(true); }
  function closeInspection() {
    setInspectionOpen(false);
  }
  function finishInspection() {
    if (inspectionOpen) return;
    setInspected(undefined);
    requestAnimationFrame(() => { if (inspectionTrigger.current?.isConnected) inspectionTrigger.current.focus(); else if (historyOpen) historyTrigger.current?.focus(); else field.current?.focus(); });
  }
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
  const count = (state?.snapshot.messages.length ?? 0) + (state?.local.outbox.length ?? 0) + (state?.snapshot.handling?.reduce((sum, item) => sum + item.consequences.length, 0) ?? 0);
  const dismissed = new Set(state?.local.dismissed ?? []);
  useContentSize(root, field, draft, `${count}/${dismissed.size}`, modelsOpen ? 'models' : inspected ? 'knowledge' : historyShown ? 'history' : destination === 'conversation' ? undefined : destination);
  const target = state?.snapshot.tasks?.find(task => task.id === state.local.draftTargetId);
  async function targetTask(id?: string) {
    try { await window.ada.targetTask(id); navigate('conversation'); field.current?.focus(); }
    catch { setError('Could not select that task. Try again.'); }
  }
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
      await window.ada.submit(content, state?.local.draftTargetId);
      setDraft(current => current === content ? '' : current);
      follow.current = true;
      if (destination !== 'conversation') navigate('conversation');
    } catch { setError('Could not save your input. Your text is still here.'); }
    finally { submissionInFlight.current = false; setSubmitting(false); field.current?.focus(); }
  }
  return <main className="workspace" data-models-open={modelsOpen} ref={root}>
    <header className="compose-area">
      <div className="drag-strip" aria-hidden="true" />
      <form className="composer" onFocusCapture={() => setHistoryOpen(false)} onPointerDown={() => setHistoryOpen(false)} onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label className="sr-only" htmlFor="input">Message</label>
        <textarea id="input" ref={field} value={draft} maxLength={maxTextLength} placeholder="Message Ada…" rows={1} autoFocus
          disabled={!state} onChange={event => void saveDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
            if (event.key === 'Escape' && !modelsOpen) { if (inspected) closeInspection(); else if (historyOpen) setHistoryOpen(false); else if (destination !== 'conversation') navigate('conversation'); else void window.ada.hide(); }
          }} />
        <div className="composer-actions">
          <span className="sr-only" role="status">{error ? 'Draft not saved' : saving ? 'Saving draft…' : draft ? 'Draft saved' : ''}</span>
          <IconButton icon="send" label="Save message" variant="primary" type="submit" disabled={!draft.trim() || submitting || !state} />
          <span className="control-divider" />
          <IconButton icon="close" label="Hide Ada" onClick={() => void window.ada.hide()} />
        </div>
      </form>
      {target && <div className="task-target"><Icon name="reply" /><span>{target.goal}</span><IconButton icon="close" label="Clear task target" onClick={() => void targetTask()} /></div>}
      <ModelPicker closeRevision={closeModels} connected={state?.connection === 'connected'} onOpenChange={open => { setModelsOpen(open); if (open) { setInspected(undefined); setHistoryOpen(false); } }} trailing={<>{screenSharing.control}{(dismissed.size > 0 || historyOpen) && <IconButton ref={historyTrigger} icon="history" label="Show dismissed inputs" aria-pressed={historyOpen} onClick={() => {
        setInspected(undefined); if (!historyOpen) setHistoryShown(true); setHistoryOpen(current => !current);
      }} />}</>} />
      {screenSharing.panel}
      {state?.connection === 'disconnected' && <InlineNotice><span>{state.error}</span><button onClick={() => void window.ada.retry()}>Retry</button></InlineNotice>}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    </header>
    {!modelsOpen && <AnimatePresence onExitComplete={finishInspection}>
      {inspected && inspectionOpen && <KnowledgeInspector key={inspected} id={inspected} sequence={state?.snapshot.sequence ?? 0} onClose={closeInspection} />}
    </AnimatePresence>}
    <AnimatePresence onExitComplete={() => { if (!historyOpen) setHistoryShown(false); }}>
      {historyOpen && !modelsOpen && !inspected && state && <Panel key="history" className="dismissed-panel" role="region" aria-label="Dismissed messages" onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); setHistoryOpen(false); field.current?.focus(); }
      }}><div className="dismissed-panel-content"><h2>Dismissed</h2>
        {dismissed.size ? <ol className="messages"><Conversation snapshot={state.snapshot} dismissed={dismissed} history onInspect={inspect}
          onRestore={id => { void window.ada.restoreInput(id).catch(() => setError('Could not restore this message.')); }} /></ol> : <p className="dismissed-empty">No dismissed messages.</p>}
      </div></Panel>}
    </AnimatePresence>
    <AnimatePresence mode="wait">
      {!modelsOpen && !inspected && !historyShown && destination !== 'conversation' && <Panel key={destination} className="destination-panel" role="region" aria-label={destination === 'costs' ? 'Costs' : destination === 'recovery' ? 'Recovery' : destination === 'toolkit' ? 'Apps' : destination === 'memory' ? 'Memory' : 'Tasks'} onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); navigate('conversation'); field.current?.focus(); }
      }}>
        {destination === 'costs' ? <Costs /> : destination === 'recovery' ? <Recovery /> : destination === 'toolkit' ? state && <Toolkit state={state} /> : destination === 'memory' ? <Memory sequence={state?.snapshot.sequence ?? 0} /> : <div className="tasks-view-content">{state?.snapshot.tasks?.length ? <Tasks tasks={state.snapshot.tasks} controls={state.local.controls} onTarget={id => void targetTask(id)} /> : <p className="tasks-view-empty">No tasks yet.</p>}</div>}
      </Panel>}
    </AnimatePresence>
    <div className="conversation" hidden={modelsOpen || Boolean(inspected) || historyShown || destination !== 'conversation'} ref={scroll} onScroll={() => {
      const view = scroll.current; if (view) follow.current = view.scrollHeight - view.scrollTop - view.clientHeight < 50;
    }}>
      <div className="conversation-content">
      <ol className="messages" aria-label="Conversation">
        {state && <Conversation snapshot={state.snapshot} dismissed={dismissed} onInspect={inspect} onDismiss={id => {
          void window.ada.dismissInput(id).catch(() => setError('Could not dismiss this input. Try again.'));
        }} />}
        {state?.local.outbox.filter(entry => !state.snapshot.messages.some(message => message.commandId === entry.command.commandId)).map(entry =>
          <MessageRow pending key={entry.command.commandId} metadata={entry.error ?? 'Waiting to send'}>{entry.command.content}</MessageRow>)}
      </ol>
      </div>
    </div>
  </main>;
}
const parameters = new URLSearchParams(location.search);
createRoot(document.getElementById('root')!).render(<MotionConfig reducedMotion="user">{location.search === '?navigation' ? <NavigationRail /> : parameters.has('application') ? <PinnedApplication /> : parameters.has('artifact') ? <ArtifactWindow /> : <App />}</MotionConfig>);
