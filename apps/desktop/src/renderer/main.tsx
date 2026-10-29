import { dismissalPolicy } from '../../../../packages/protocol/src/dismissal.ts';
import { useAlertSounds } from './sound-settings.tsx';
import { PluginThemeProvider } from './plugin-theme.tsx';
import { AttachmentChips, useAttachments } from './attachments.tsx';
import { useScreenSharing } from './screen-sharing.tsx';
import { ShareCompanion } from './share-companion.tsx';
import { Costs } from './costs.tsx';
import { DevicesView, ServerManager } from './devices.tsx';
import { Recovery } from './recovery.tsx';
import { Toolkit } from './toolkit.tsx';
import { PinnedApplication } from './pinned.tsx';
import { Memory } from './memory.tsx';
import { MemoryInsights, useMemoryInsights } from './memory-insights.tsx';
import { ReminderInbox, useReminderInbox } from './reminder-inbox.tsx';
import { useLatestMessages } from './use-latest-messages.ts';
import { ArtifactWindow } from './artifact.tsx';
import { NavigationRail } from './navigation.tsx';
import { ReminderPopups } from './reminder-popup.tsx';
import { Onboarding, needsOnboarding } from './onboarding.tsx';
import type { Destination } from '../../../../packages/protocol/src/navigation.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig } from 'motion/react';
import { createRoot } from 'react-dom/client';
import { maxTextLength, type DesktopBridge, type DesktopState } from '../../../../packages/protocol/src/index.ts';
import './style.css';
import { useContentSize } from './use-content-size.ts';
import { Icon, IconButton, InlineNotice, MessageRow } from './design-system/components.tsx';
import { ModelPicker } from './models.tsx';
import { TaskThreadNavigation } from './tasks.tsx';
import { TaskWorkspace } from './task-workspace.tsx';
import { Conversation } from './conversation.tsx';
import { ContextIndicator } from './context-indicator.tsx';
import { ScrollLoader } from './scroll-loader.tsx';
import { DismissedMessages } from './dismissed-messages.tsx';
import { conversationTaskAnswers, taskAnswerDismissed } from '../../../../packages/protocol/src/conversation-visibility.ts';
import { StopReply } from './reply-control.tsx';
import { KnowledgeInspector } from './knowledge.tsx';
import { Panel } from './design-system/panel.tsx';
import { useNavigationShortcuts } from './use-navigation-shortcuts.ts';
import { useResizeScrollbars } from './use-resize-scrollbars.ts';
import { WindowExpansion, useWindowExpansion } from './window-expansion.tsx';

declare global { interface Window { ada: DesktopBridge } }

function App() {
  const expansion = useWindowExpansion();
  useResizeScrollbars();
  useAlertSounds();
  const [state, setState] = useState<DesktopState>();
  useNavigationShortcuts(window.ada.shortcut, state?.local.navigationShortcuts);
  const screenSharing = useScreenSharing(state?.connection === 'connected');
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string>();
  const attachments = useAttachments(setError);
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
      setDestination(next.destination); screenSharing.close(); setCloseModels(value => value + 1); setInspected(undefined);
    };
    const unsubscribe = window.ada.onNavigation(receive);
    void window.ada.navigation().then(receive).catch(() => setError('Navigation is unavailable.'));
    return () => { alive = false; unsubscribe(); };
  }, []);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [showDismissed, setShowDismissed] = useState(false);
  const [showDismissedTasks, setShowDismissedTasks] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [inspected, setInspected] = useState<string>();
  const [inspectedRevision, setInspectedRevision] = useState<string>();
  const [inspectionOpen, setInspectionOpen] = useState(false);
  const inspectionTrigger = useRef<HTMLElement | null>(null);
  const submissionInFlight = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const [loadingHistory, setLoadingHistory] = useState(false), [historyError, setHistoryError] = useState<string>();
  const historyBusy = useRef(false);
  const historyAnchor = useRef<{ id?: string; top?: number; scrollTop: number; height: number; cursor?: number | null } | null>(null);
  const root = useRef<HTMLElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  function inspect(id: string) { inspectionTrigger.current = document.activeElement as HTMLElement | null; setInspectedRevision(undefined); setInspected(id); setInspectionOpen(true); }
  function closeInspection() {
    setInspectionOpen(false);
  }
  function finishInspection() {
    if (inspectionOpen) return;
    setInspected(undefined);
    requestAnimationFrame(() => { if (inspectionTrigger.current?.isConnected) inspectionTrigger.current.focus(); else field.current?.focus(); });
  }
  const draftVersion = useRef(0);
  const follow = useRef(true);
  useLayoutEffect(() => {
    const anchor = historyAnchor.current, view = scroll.current;
    if (!anchor || !view || anchor.cursor === state?.snapshot.history?.olderCursor) return;
    historyAnchor.current = null;
    const retained = anchor.id ? view.querySelector<HTMLElement>(`[data-command-id="${CSS.escape(anchor.id)}"]`) : undefined;
    if (retained && anchor.top !== undefined) view.scrollTop += retained.getBoundingClientRect().top - view.getBoundingClientRect().top - anchor.top;
    else view.scrollTop = anchor.scrollTop + view.scrollHeight - anchor.height;
  }, [state?.snapshot.messages, state?.snapshot.history?.olderCursor]);
  const ready = state !== undefined;
  const serverReady = state?.connection === 'connected';
  const memoryInsights = useMemoryInsights(serverReady, state?.connectionEpoch ?? 0);
  const reminders = useReminderInbox(serverReady, state?.connectionEpoch ?? 0);
  useLatestMessages(() => {
    setShowDismissed(false); historyAnchor.current = null; follow.current = true;
    scroll.current?.scrollTo({ top: scroll.current.scrollHeight });
  }, reminders.refresh, () => setError('Could not load the latest messages. Try again.'));
  function dismissCurrentView() {
    if (destination === 'tasks' && !showDismissedTasks) void window.ada.dismissAllTasks().catch(() => setError('Could not dismiss tasks.'));
    else if (destination === 'conversation' && !showDismissed && !memoryInsights.dismissing && !reminders.dismissing) void Promise.all([memoryInsights.dismissAll(), reminders.dismiss()]);
  }
  useEffect(() => window.ada.onShortcutAction(action => {
    if (action === 'share') screenSharing.toggle();
    else if (action === 'pin') void window.ada.setKeepOpen(!state?.local.keepOpen).catch(() => setError('Could not change the window setting.'));
    else if (action === 'expand') void expansion.change(!expansion.expanded).catch(() => setError('Could not resize Ada.'));
    else if (action === 'dismiss' && !document.querySelector('dialog[open]')) dismissCurrentView();
  }), [screenSharing, state?.local.keepOpen, expansion, destination, showDismissed, showDismissedTasks, memoryInsights, reminders]);
  useEffect(() => { if (ready && destination === 'conversation' && !modelsOpen && !screenSharing.open && !inspected) field.current?.focus(); }, [ready]);
  useEffect(() => {
    let alive = true;
    let initialized = false;
    let receivedEvent = false;
    const receive = (next: DesktopState) => {
      if (!alive) return;
      setState(next);
      if (!initialized) { initialized = true; setDraft(next.local.draft); attachments.initialize(next.local.draftAttachments ?? []); }
    };
    const unsubscribe = window.ada.subscribe(next => { receivedEvent = true; receive(next); });
    void window.ada.state().then(initial => { if (!receivedEvent) receive(initial); }).catch(() => setError('Could not load your conversation. Reopen Ada to try again.'));
    return () => { alive = false; unsubscribe(); };
  }, []);
  const count = (state?.snapshot.messages.length ?? 0) + (state?.local.outbox.length ?? 0) + (state?.snapshot.handling?.reduce((sum, item) => sum + item.consequences.length, 0) ?? 0);
  const dismissible = state && dismissalPolicy(state.snapshot, state.local);
  const dismissed = new Set((state?.local.dismissed ?? []).filter(id => !dismissible?.protectedInputIds.has(id)));
  const hiddenTasks = (state?.local.dismissedTasks ?? []).filter(id => !dismissible?.protectedTaskIds.has(id));
  const dismissedTaskAnswers = new Set(state?.local.dismissedTaskAnswers ?? []);
  const hasDismissibleMessages = reminders.page.items.length > 0 || memoryInsights.page.items.length > 0 || Boolean(state && (state.snapshot.messages.some(message => !dismissed.has(message.commandId) && dismissible!.input(message.commandId)) || conversationTaskAnswers(state.snapshot).some(task => !taskAnswerDismissed(task, dismissed, dismissedTaskAnswers) && (task.sourceCommandId ? dismissible!.input(task.sourceCommandId) : dismissible!.task(task)))));
  const hasDismissibleTasks = Boolean(state?.snapshot.tasks?.some(task => !hiddenTasks.includes(task.id) && dismissible!.task(task, true)));
  const activeReply = state?.snapshot.handling?.find(item => ['pending', 'interpreting'].includes(item.status) && !item.deleted);
  const answerRevision = state ? conversationTaskAnswers(state.snapshot).map(task => `${task.id}/${task.revision}`).join(',') : '';
  const conversationRevision = `${(state?.snapshot.handling ?? []).map(item => `${item.commandId}/${item.revision}`).join(',')}/${answerRevision}`;
  useContentSize(root, field, draft, `${count}/${dismissed.size}/${dismissedTaskAnswers.size}/${reminders.page.items.length}/${state?.snapshot.sequence ?? 0}`, screenSharing.open ? 'screen' : modelsOpen || destination === 'settings' ? 'models' : inspected ? 'knowledge' : destination === 'conversation' ? showDismissed ? 'history' : undefined : destination, Boolean(screenSharing.share), contextOpen);
  const target = state?.snapshot.tasks?.find(task => task.id === state.local.draftTargetId);
  async function targetTask(id?: string) {
    try { await window.ada.targetTask(id); navigate('conversation'); field.current?.focus(); }
    catch { setError('Could not select that task. Try again.'); }
  }
  const reminderRevision = reminders.page.items.map(item => item.id).join(',');
  useEffect(() => { if (follow.current) scroll.current?.scrollTo({ top: scroll.current.scrollHeight }); }, [count, reminderRevision]);
  useEffect(() => {
    const view = scroll.current;
    const messages = view?.querySelector('.messages');
    if (!view || !messages) return;
    const observer = new ResizeObserver(() => {
      if (follow.current) view.scrollTop = view.scrollHeight;
    });
    observer.observe(messages);
    observer.observe(view);
    return () => observer.disconnect();
  }, []);
  async function saveDraft(content: string) {
    setDraft(content); setSaving(true); setError(undefined);
    const revision = ++draftVersion.current;
    try { await window.ada.saveDraft(content); }
    catch { if (revision === draftVersion.current) setError('Could not save this draft. Keep this window open and try again.'); }
    finally { if (revision === draftVersion.current) setSaving(false); }
  }
  async function submit() {
    if ((!draft.trim() && !attachments.items.length) || attachments.busy || submissionInFlight.current) return;
    submissionInFlight.current = true;
    const content = draft, sentAttachments = attachments.items;
    setSubmitting(true); setError(undefined);
    try {
      await window.ada.submit(content, state?.local.draftTargetId, sentAttachments);
      attachments.sent(new Set(sentAttachments.map(item => item.id)));
      setDraft(current => current === content ? '' : current);
      follow.current = true;
      if (destination !== 'conversation') navigate('conversation');
    } catch { setError('Could not save your input. Your text is still here.'); }
    finally { submissionInFlight.current = false; setSubmitting(false); field.current?.focus(); }
  }
  // First run: a fresh install with no model connected opens the setup guide. Settings can reopen it.
  const [setup, setSetup] = useState(false);
  const onboarded = state?.local.onboarded, connectedToServer = state?.connection === 'connected';
  useEffect(() => {
    if (!connectedToServer || onboarded === true) { setSetup(false); return; }
    if (onboarded === false) { setSetup(true); return; }
    let current = true;
    void window.ada.models().then(models => { if (current) setSetup(needsOnboarding(models)); }).catch(() => {});
    return () => { current = false; };
  }, [connectedToServer, onboarded]);
  if (setup) return <Onboarding shortcut={state?.local.shortcut} onFinish={async () => { await window.ada.setOnboarded(true); setSetup(false); }} />;
  if (screenSharing.share) return <ShareCompanion share={screenSharing.share} muted={screenSharing.muted} frames={screenSharing.frames} snapshot={state?.snapshot} outbox={state?.local.outbox} draft={draft} attachments={attachments} submitting={submitting} error={error ?? screenSharing.error} onDraft={text => { void saveDraft(text); }} onSubmit={() => { void submit(); }} stop={() => screenSharing.stop()} />;
  return <main className="workspace" data-models-open={modelsOpen} data-screen-open={screenSharing.open} ref={root}
    data-file-drag={attachments.dragging} {...attachments.drop}>
    <header className="compose-area">
      <div className="drag-strip" aria-hidden="true" />
      <form className="composer" onSubmit={event => { event.preventDefault(); void submit(); }}>
        <div className="composer-field"><label className="sr-only" htmlFor="input">Message</label>
        <textarea id="input" ref={field} value={draft} maxLength={maxTextLength} placeholder="Message Ada…" rows={1} autoFocus
          disabled={!state} onPaste={attachments.paste} onChange={event => void saveDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void submit(); }
            if (event.key === 'Escape' && !modelsOpen) { if (inspected) closeInspection(); else if (destination !== 'conversation') navigate('conversation'); else void window.ada.hide(); }
          }} />
        <AttachmentChips items={attachments.items} onRemove={attachments.remove} />
        {attachments.busy && <span className="attachment-saving" role="status">Saving attachments…</span>}
        </div>
        <div className="composer-actions">
          <span className="sr-only" role="status">{error ? 'Draft not saved' : saving ? 'Saving draft…' : draft ? 'Draft saved' : ''}</span>
          <div className="reply-actions"><ContextIndicator connected={Boolean(serverReady)} epoch={state?.connectionEpoch ?? 0} revision={conversationRevision} onOpenChange={setContextOpen} />
          {activeReply && !draft.trim() && !attachments.items.length ? <StopReply commandId={activeReply.commandId} compact /> : <IconButton icon="send" label="Save message" variant="primary" type="submit" disabled={(!draft.trim() && !attachments.items.length) || attachments.busy || submitting || !state} />}</div>
          <span className="control-divider" />
          <IconButton icon="close" label="Hide Ada" onClick={() => void window.ada.hide()} />
        </div>
      </form>
      {target && <div className="task-target"><Icon name="reply" /><span>{target.goal}</span><IconButton icon="close" label="Clear task target" onClick={() => void targetTask()} /></div>}
      <ModelPicker settingsSelected={destination === 'settings'} onSettingsRequested={() => navigate('settings')} onSettingsClose={() => navigate('conversation')} autoHide={state?.local.autoHide !== false} openExpanded={Boolean(state?.local.openExpanded)} closeRevision={closeModels} connected={state?.connection === 'connected'} shortcut={state?.local.shortcut} onOpenChange={open => { setModelsOpen(open); if (open) { setInspected(undefined); screenSharing.close(); } }} trailing={<>{screenSharing.control}<IconButton icon="pin" className="pin-toggle" label={state?.local.keepOpen ? 'Unpin Ada' : 'Keep Ada on top'} aria-pressed={Boolean(state?.local.keepOpen)} onClick={() => {
        void window.ada.setKeepOpen(!state?.local.keepOpen).catch(() => setError('Could not change the window setting.'));
      }} />{destination === 'conversation' && <IconButton icon="history" disabled={!showDismissed && dismissed.size === 0 && dismissedTaskAnswers.size === 0} label={showDismissed ? 'Show conversation' : 'Show dismissed messages'} aria-pressed={showDismissed} onClick={() => setShowDismissed(value => !value)} />}<IconButton className="window-expand-toggle" icon="expand" label={expansion.expanded ? 'Compact window' : 'Expand window'} aria-pressed={expansion.expanded} onClick={() => void expansion.change(!expansion.expanded).catch(() => setError('Could not resize Ada.'))} />{destination === 'conversation' && <IconButton icon="archive" label="Dismiss all messages" disabled={showDismissed || memoryInsights.dismissing || reminders.dismissing || !hasDismissibleMessages} onClick={() => {
        dismissCurrentView();
      }} />}{destination === 'tasks' && <IconButton icon="archive" label="Dismiss all tasks" disabled={showDismissedTasks || !hasDismissibleTasks} onClick={dismissCurrentView} />}</>} />
      {screenSharing.panel}
      {state?.connection !== 'connected' && <div className="connection-progress" role="status"><span className="loading-dot" aria-hidden="true" />{state?.connection === 'disconnected' ? 'Reconnecting… Your messages are saved.' : 'Starting Ada…'}</div>}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    </header>
    {!screenSharing.open && !modelsOpen && <AnimatePresence onExitComplete={finishInspection}>
      {inspected && inspectionOpen && <KnowledgeInspector key={`${inspected}/${inspectedRevision ?? ''}`} id={inspected} revisionId={inspectedRevision} sequence={state?.snapshot.sequence ?? 0} onClose={closeInspection} />}
    </AnimatePresence>}
    <AnimatePresence mode="wait">
      {!screenSharing.open && !modelsOpen && !inspected && destination !== 'conversation' && destination !== 'settings' && <Panel key={destination} className="destination-panel" role="region" aria-label={destination === 'devices' ? 'Devices' : destination === 'costs' ? 'Costs' : destination === 'recovery' ? 'Recovery' : destination === 'toolkit' ? 'Apps' : destination === 'memory' ? 'Memory' : 'Tasks'} onKeyDown={event => {
        if (event.key === 'Escape') { event.stopPropagation(); navigate('conversation'); field.current?.focus(); }
      }}>
        {destination === 'devices' ? <DevicesView compact /> : destination === 'costs' ? <Costs ready={serverReady} connectionEpoch={state?.connectionEpoch ?? 0} /> : destination === 'recovery' ? <Recovery /> : destination === 'toolkit' ? state && <Toolkit state={state} /> : destination === 'memory' ? <Memory sequence={state?.snapshot.sequence ?? 0} ready={serverReady} connectionEpoch={state?.connectionEpoch ?? 0} /> : <TaskWorkspace protectedIds={dismissible?.protectedTaskIds} tasks={state?.snapshot.tasks ?? []} controls={state?.local.controls} dismissedTasks={hiddenTasks} dismissed={showDismissedTasks} onDismissed={setShowDismissedTasks} ready={serverReady} connectionEpoch={state?.connectionEpoch ?? 0} onTarget={id => void targetTask(id)} onDismiss={id => { void window.ada.dismissTask(id).catch(() => setError('Could not dismiss this task.')); }} />}
      </Panel>}
    </AnimatePresence>
    <div className="conversation" hidden={screenSharing.open || modelsOpen || Boolean(inspected) || destination !== 'conversation'} ref={scroll} onScroll={() => {
      if (historyAnchor.current || state?.snapshot.history?.awayFromLatest) { follow.current = false; return; }
      const view = scroll.current; if (view) follow.current = view.scrollHeight - view.scrollTop - view.clientHeight < 50;
    }}>
      {showDismissed ? <DismissedMessages dismissed={dismissed} dismissedTaskAnswers={dismissedTaskAnswers} revision={conversationRevision} epoch={state?.connectionEpoch ?? 0} onInspect={inspect} /> : <div className="conversation-content">
      {state?.snapshot.history && <>
      <ScrollLoader cursor={state?.snapshot.history?.olderCursor} busy={loadingHistory} error={historyError} load={async () => {
        if (historyBusy.current) return;
        historyBusy.current = true;
        const view = scroll.current, top = view?.scrollTop ?? 0, height = view?.scrollHeight ?? 0;
        const anchor = view && [...view.querySelectorAll<HTMLElement>('[data-command-id]')].find(element => element.getBoundingClientRect().bottom > view.getBoundingClientRect().top);
        historyAnchor.current = { id: anchor?.dataset.commandId, top: anchor && view ? anchor.getBoundingClientRect().top - view.getBoundingClientRect().top : undefined, scrollTop: top, height, cursor: state?.snapshot.history?.olderCursor };
        follow.current = false; setLoadingHistory(true); setHistoryError(undefined);
        try { await window.ada.olderConversation(); }
        catch { historyAnchor.current = null; setHistoryError('Could not load earlier messages.'); }
        finally { historyBusy.current = false; setLoadingHistory(false); }
      }} label="Loading earlier messages..." />
      {state?.snapshot.history?.awayFromLatest && <div className="history-actions"><button className="text-button history-load" onClick={() => { historyAnchor.current = null; follow.current = true; void window.ada.latestConversation().catch(() => setError('Could not load recent messages.')); }}><Icon name="chevron" />Latest messages</button></div>}
      </>}
      <ol className="messages" aria-label="Conversation">
        <MemoryInsights insights={memoryInsights} onInspect={reference => { inspect(reference.recordId); setInspectedRevision(reference.revisionId); }} />
        {state && <Conversation controls={state.local.controls} pendingInputs={state.local.outbox} draft={draft} draftTargetId={state.local.draftTargetId} snapshot={state.snapshot} dismissed={dismissed} dismissedTaskAnswers={dismissedTaskAnswers} onInspect={inspect} ready={state.connection === 'connected'} connectionEpoch={state.connectionEpoch}
        onDismissTaskAnswer={id => { void window.ada.dismissTaskAnswer(id).catch(() => setError('Could not dismiss this answer. Try again.')); }} onDismiss={id => {
          void window.ada.dismissInput(id).catch(() => setError('Could not dismiss this input. Try again.'));
        }} />}
        <ReminderInbox inbox={reminders} />
        {state?.local.outbox.filter(entry => !state.snapshot.messages.some(message => message.commandId === entry.command.commandId)).map(entry =>
          <MessageRow pending key={entry.command.commandId} metadata={entry.error ?? 'Waiting to send'}>{entry.command.content}<AttachmentChips items={entry.command.attachments} /></MessageRow>)}
      </ol>
      </div>}
    </div>
  </main>;
}
const parameters = new URLSearchParams(location.search);
if (parameters.has('server-manager')) document.title = 'Ada Server';
createRoot(document.getElementById('root')!).render(<MotionConfig reducedMotion="user"><PluginThemeProvider>{parameters.has('server-manager') ? <ServerManager /> : location.search === '?navigation' ? <NavigationRail /> : location.search === '?reminders' ? <ReminderPopups /> : parameters.has('application') ? <PinnedApplication /> : parameters.has('artifact') ? <ArtifactWindow /> : <WindowExpansion><TaskThreadNavigation><App /></TaskThreadNavigation></WindowExpansion>}</PluginThemeProvider></MotionConfig>);
