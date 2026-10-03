import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { allModelChoices as modelChoices, isCodexModel, isLocalModel, codexEffortsFor, type CodexEffort, type ModelAttempt, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { ModelBrandIcon } from './design-system/brand-icon.tsx';
import { EmbeddingSettings } from './embedding-settings.tsx';
import { Panel } from './design-system/panel.tsx';
import { SelectField } from './design-system/select.tsx';
import { selectModelRoute } from './model-selection.ts';
import { WebSearchSettings } from './web-search-settings.tsx';
import './models.css';

import { ModelPanelTabs, type ModelPanelView } from './model-panel-tabs.tsx';
import { ModelList } from './model-list.tsx';
import { ModelConnection } from './model-connection.tsx';
import { ModelShortcut } from './model-shortcut.tsx';
import { LocalModelSettings } from './local-model-settings.tsx';
import { onModelSettingsChanged } from './model-settings-events.ts';

export function ModelPicker({ connected, onOpenChange, trailing, closeRevision = 0, shortcut }: { closeRevision?: number; connected: boolean; onOpenChange(open: boolean): void; trailing?: ReactNode; shortcut?: string }) {
  const [view, setView] = useState<ModelPanelView>('models');
  const [localSetup, setLocalSetup] = useState(false);
  const [state, setState] = useState<ModelState>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState<ModelAttempt>();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const tabScroll = useRef({ models: 0, settings: 0 });
  const refreshModels = useRef<(() => void) | undefined>(undefined);
  const modelReadRevision = useRef(0);
  const reduced = useReducedMotion();
  const tabTransition = { duration: reduced ? 0 : .18, ease: 'easeOut' as const };
  const tabAnimation = (tab: ModelPanelView) => ({ opacity: view === tab ? 1 : 0, y: reduced || view === tab ? 0 : 6 });
  const openRef = useRef(false);
  const selected = state?.configuration.selected ?? modelChoices[0].id;
  const isCodex = isCodexModel(selected);
  const isLocal = isLocalModel(selected);
  const selectedName = isLocal ? state?.configuration.local?.model ?? 'Local model' : modelChoices.find(model => model.id === selected)?.name ?? 'Models';
  const selectedRoute = state?.configuration.routes.find(route => route.model === selected);
  async function action(work: () => Promise<void>) {
    modelReadRevision.current++;
    setBusy(true); setError('');
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message.split('Error: ').at(-1)! : 'Model settings are unavailable.'); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (!connected) return;
    let alive = true, timer: ReturnType<typeof setTimeout>;
    async function load() {
      const revision = ++modelReadRevision.current;
      clearTimeout(timer);
      try { const next = await window.ada.models(); if (alive && revision === modelReadRevision.current) setState(next); }
      catch { if (alive && revision === modelReadRevision.current) timer = setTimeout(() => void load(), 1500); }
    }
    const refresh = () => void load();
    refreshModels.current = refresh;
    const unsubscribe = onModelSettingsChanged(refresh);
    void load();
    return () => { alive = false; clearTimeout(timer); unsubscribe(); refreshModels.current = undefined; };
  }, [connected]);
  useEffect(() => { toggle(false); }, [closeRevision]);
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = tabScroll.current[view]; }, [view, open]);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>(view === 'models' ? '[aria-checked="true"]' : '#model-tab-settings')?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const focusComposer = (event: Event) => { if (event.target instanceof Element && event.target.closest('.composer, .task-target')) toggle(false); };
    document.addEventListener('focusin', focusComposer);
    document.addEventListener('pointerdown', focusComposer);
    return () => { document.removeEventListener('focusin', focusComposer); document.removeEventListener('pointerdown', focusComposer); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    // Nested menus consume their own Escape. This also covers the brief body-focus
    // interval while a closing menu restores its trigger.
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); close(); } };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [open]);
  useEffect(() => {
    if (!attempt || (attempt.status !== 'running' && !attempt.accountingPending)) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { const next = await window.ada.modelAttempt(attempt.id); if (alive && next) setAttempt(next); }
      catch { if (alive) setError('Could not refresh this response. Reopen model settings to reconnect.'); }
      if (alive) timer = setTimeout(poll, attempt.status === 'running' ? 200 : 5000);
    };
    void poll(); return () => { alive = false; clearTimeout(timer); };
  }, [attempt?.id, attempt?.status, attempt?.accountingPending]);
  function toggle(value: boolean) {
    if (!value && scroll.current) tabScroll.current[view] = scroll.current.scrollTop;
    openRef.current = value; setOpen(value); if (value) onOpenChange(true);
    if (value) refreshModels.current?.();
  }
  function close() { toggle(false); trigger.current?.focus(); }
  function changeView(next: ModelPanelView) {
    if (next === view) return;
    tabScroll.current[view] = scroll.current?.scrollTop ?? 0;
    setView(next);
  }
  async function select(id: string) {
    if (!state || busy) return;
    if (isLocalModel(id) && !state.configuration.local) { setLocalSetup(true); return; }
    setLocalSetup(false);
    await action(async () => {
      const result = await selectModelRoute(state, id, () => window.ada.models(true), configuration => window.ada.configureModels(configuration));
      setState(result.state);
      if (result.error) setError(result.error);
    });
  }
  return <>
    <div className="model-bar"><button ref={trigger} className="model-trigger" disabled={!state} aria-busy={!state} aria-expanded={open} aria-haspopup="dialog" onClick={() => toggle(!open)}>
      {state ? <><ModelBrandIcon model={selected} compact /><span className="model-trigger-label" title={selectedName}>{selectedName}</span><Icon name="chevron" /></> : connected ? <><span className="loading-dot" aria-hidden="true" /><span role="status">Loading models…</span></> : null}
    </button>{trailing && <span className="model-bar-actions" onClick={() => toggle(false)}>{trailing}</span>}</div>
    <AnimatePresence onExitComplete={() => { if (!openRef.current) onOpenChange(false); }}>
    {open && <Panel key="models" className="model-panel" ref={panel} role="dialog" aria-label="Model settings">
      <ModelPanelTabs view={view} change={changeView} busy={busy} refresh={() => void action(async () => setState(await window.ada.models(true)))} />
      <div className="model-panel-scroll" ref={scroll}><div className="model-panel-content">
      <motion.div initial={false} animate={tabAnimation('models')} transition={tabTransition} role="tabpanel" id="model-panel-models" aria-labelledby="model-tab-models" hidden={view !== 'models'}>
      <ModelList state={state} busy={busy} select={id => void select(id)} />
      {isCodex && state && <div className="model-setting"><SelectField label="Reasoning" icon="spark" value={selectedRoute?.effort ?? 'medium'} disabled={busy}
        options={codexEffortsFor(selected).map(value => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1), icon: 'spark' as const }))}
        onChange={value => void action(async () => setState(await window.ada.configureModels({ ...state.configuration,
          routes: state.configuration.routes.map(route => route.model === selected ? { ...route, effort: value as CodexEffort } : route) })))} /></div>}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      <div hidden={!isLocal && !localSetup}>{state && <LocalModelSettings key={JSON.stringify([state.configuration.local, state.configuration.localModels])} state={state} busy={busy} visible={isLocal || localSetup} refresh={baseUrl => window.ada.localModels(baseUrl)}
        save={configuration => void action(async () => { setState(await window.ada.configureModels(configuration)); setLocalSetup(false); })} />}</div>
      <div hidden={isLocal || localSetup}>{state && <ModelConnection state={state} busy={busy} testing={attempt?.status === 'running'} setState={setState} action={action}
        test={() => void action(async () => setAttempt(await window.ada.testModel(selected)))} />}</div>
      {isLocal && <div className="model-test"><button className="text-button" disabled={busy || attempt?.status === 'running'} onClick={() => void action(async () => setAttempt(await window.ada.testModel(selected)))}><Icon name="play" />Test selected model</button></div>}
      {attempt && <div className="model-test-output model-test-result" role="status"><p>{attempt.text || attempt.error || (typeof attempt.continuation?.refusal === 'string' ? attempt.continuation.refusal : attempt.status === 'running' ? 'Connecting…' : 'No text returned.')}</p><small>{modelChoices.find(choice => choice.id === attempt.model)?.name} {attempt.status}{attempt.error && attempt.text ? `: ${attempt.error}` : ''} {isLocalModel(attempt.model) ? 'No API fee' : isCodexModel(attempt.model) ? 'Subscription' : attempt.usage.cost === null ? 'Cost unknown' : `$${attempt.usage.cost.toFixed(6)}`}</small>{attempt.status === 'running' && <button className="text-button" onClick={() => void window.ada.cancelModel(attempt.id)}><Icon name="stop" />Stop</button>}</div>}
      </motion.div>
      <motion.div initial={false} animate={tabAnimation('settings')} transition={tabTransition} role="tabpanel" id="model-panel-settings" aria-labelledby="model-tab-settings" hidden={view !== 'settings'}>
      {state && <EmbeddingSettings configuration={state.configuration} metadata={state.embeddingMetadata} busy={busy}
        onChange={embedding => void action(async () => setState(await window.ada.configureModels({ ...state.configuration, embedding })))} />}
      <WebSearchSettings />
      <ModelShortcut shortcut={shortcut} busy={busy} />
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      </motion.div>
    </div></div></Panel>}
    </AnimatePresence>
  </>;
}
