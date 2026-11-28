import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { allModelChoices as modelChoices, cliChoice, localChoice, isCodexModel, codexWebSearch, isLocalModel, type ModelAttempt, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { ViewTitle, Icon, InlineNotice } from './design-system/components.tsx';
import { ModelBrandIcon } from './design-system/brand-icon.tsx';
import { EmbeddingSettings } from './embedding-settings.tsx';
import { Panel } from './design-system/panel.tsx';
import { selectModelRoute } from './model-selection.ts';
import './models.css';
import { SettingsCategories, type SettingsCategory } from './settings-categories.tsx';
import { SoundSettings } from './sound-settings.tsx';
import { DisplaySettings } from './display-settings.tsx';
import { WindowSettings } from './window-settings.tsx';
import { StartupSettings } from './startup-settings.tsx';
import { NavigationShortcutSettings } from './navigation-shortcuts.tsx';
import { DataSecuritySettings } from './data-security-settings.tsx';
import { PersonalSourceSettings } from './personal-source.tsx';

import { ModelPanelTabs, type ModelPanelView } from './model-panel-tabs.tsx';
import { ModelList } from './model-list.tsx';
import { ModelConnections } from './model-connection.tsx';
import { PluginLibrary } from './plugin-library.tsx';
import { ModelShortcut } from './model-shortcut.tsx';
import { LocalModelSettings } from './local-model-settings.tsx';
import { onModelSettingsChanged, onOpenModelSettings, onOpenPluginSettings } from './model-settings-events.ts';
import { ModelTestResult } from './model-test-result.tsx';
import { ModelReasoning } from './model-reasoning.tsx';
import { RecentThreadSettings } from './recent-thread-settings.tsx';
import { AddOpenRouterModel } from './openrouter-models.tsx';
import { ModelWebSearch } from './model-web-search.tsx';
import { mutateModelConfiguration, updateModelRoute, type ModelConfigurationMutation } from './model-configuration-mutations.ts';

export function ModelPicker({ connected, onOpenChange, trailing, closeRevision = 0, shortcut, autoHide = true, openExpanded = false, settingsSelected = false, onSettingsRequested, onSettingsClose }: { settingsSelected?: boolean; onSettingsRequested?(): void; onSettingsClose?(): void; closeRevision?: number; connected: boolean; onOpenChange(open: boolean): void; trailing?: ReactNode; shortcut?: string; autoHide?: boolean; openExpanded?: boolean }) {
  const [view, setView] = useState<ModelPanelView>('models');
  const [localSetup, setLocalSetup] = useState(false);
  const [category, setCategory] = useState<SettingsCategory>('general');
  const [state, setState] = useState<ModelState>();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false), [presented, setPresented] = useState(false);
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
  const tabAnimation = (tab: ModelPanelView) => ({ opacity: view === tab ? 1 : 0 });
  const openRef = useRef(false);
  const selected = state?.configuration.selected ?? modelChoices[0].id;
  const selectedRoute = state?.configuration.routes.find(route => route.model === selected);
  const isLocal = isLocalModel(selected);
  const selectedName = isLocal ? state?.configuration.local?.model ?? 'Local model' : modelChoices.find(model => model.id === selected)?.name ?? state?.catalog.find(model => model.id === selected)?.name ?? selected;
  async function action(work: () => Promise<void>) {
    modelReadRevision.current++;
    setBusy(true); setError('');
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message.split('Error: ').at(-1)! : 'Model settings are unavailable.'); }
    finally { setBusy(false); }
  }
  async function updateConfiguration(change: ModelConfigurationMutation) {
    modelReadRevision.current++;
    setState(await mutateModelConfiguration(change));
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
  useEffect(() => { if (!settingsSelected) toggle(false); }, [closeRevision]);
  useEffect(() => onOpenModelSettings(() => { setCategory('connectors'); if (onSettingsRequested) onSettingsRequested(); else { changeView('settings'); toggle(true); } }), [onSettingsRequested]);
  useEffect(() => onOpenPluginSettings(() => { setCategory('plugins'); if (onSettingsRequested) onSettingsRequested(); else { changeView('settings'); toggle(true); } }), [onSettingsRequested]);
  useEffect(() => { changeView(settingsSelected ? 'settings' : 'models'); toggle(settingsSelected); }, [settingsSelected]);
  useLayoutEffect(() => { if (scroll.current) scroll.current.scrollTop = view === 'settings' ? 0 : tabScroll.current[view]; }, [view, open]);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>(view === 'models' ? '[aria-checked="true"]' : '[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
  }, [open, view]);
  useEffect(() => {
    // The model dropdown yields to the composer. Settings is a destination like Tasks or Memory and stays open.
    if (!open || settingsSelected) return;
    const focusComposer = (event: Event) => { if (event.target instanceof Element && event.target.closest('.composer, .task-target')) toggle(false); };
    document.addEventListener('focusin', focusComposer);
    document.addEventListener('pointerdown', focusComposer);
    return () => { document.removeEventListener('focusin', focusComposer); document.removeEventListener('pointerdown', focusComposer); };
  }, [open, settingsSelected]);
  useEffect(() => {
    if (!open) return;
    // Nested menus consume their own Escape. This also covers the brief body-focus
    // interval while a closing menu restores its trigger.
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('dialog:modal')) { event.preventDefault(); close(); } };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
    // Re-register when Settings is selected, so closing it also leaves the Settings destination.
  }, [open, settingsSelected]);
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
    if (!value && settingsSelected) onSettingsClose?.();
    if (!value && scroll.current) tabScroll.current[view] = scroll.current.scrollTop;
    openRef.current = value; setOpen(value); if (value) { setMounted(true); setPresented(true); onOpenChange(true); }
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
    if (isLocalModel(id) && !state.configuration.local) { setLocalSetup(true); setCategory('models'); changeView('settings'); onSettingsRequested?.(); return; }
    setLocalSetup(false);
    await action(async () => {
      await updateConfiguration(async (configuration, latest) => {
        const result = await selectModelRoute({ ...latest, configuration }, id, () => window.ada.models(true), next => Promise.resolve({ ...latest, configuration: next }));
        if (result.error) throw new Error(result.error);
        return result.state.configuration;
      });
    });
  }
  return <>
    <div className="model-bar"><button ref={trigger} className="model-trigger" disabled={!state} aria-busy={!state} aria-expanded={open} aria-haspopup="dialog" onClick={() => toggle(!open)}>
      {state ? <><ModelBrandIcon model={selected} compact /><span className="model-trigger-label" title={selectedName}>{selectedName}</span><Icon name="chevron" /></> : connected ? <><span className="loading-dot" aria-hidden="true" /><span role="status">Loading models…</span></> : null}
    </button>{trailing && <span className="model-bar-actions" onClick={event => { if (!(event.target instanceof Element && event.target.closest('.window-expand-toggle, .pin-toggle'))) toggle(false); }}>{trailing}</span>}</div>
    {mounted && <Panel key="models" visible={open} onHidden={() => { if (!openRef.current) { setPresented(false); onOpenChange(false); } }} className={presented ? 'model-panel' : 'model-panel-retained'} ref={panel} role="dialog" aria-label={onSettingsRequested ? settingsSelected ? 'Settings' : 'Models' : 'Models and Settings'}>
      {onSettingsRequested ? <div className="model-panel-navigation view-heading"><ViewTitle id="model-panel-title" icon={settingsSelected ? 'settings' : 'model'}>{settingsSelected ? 'Settings' : 'Models'}</ViewTitle><button hidden={settingsSelected} className="text-button model-refresh" aria-label="Refresh model information" disabled={busy} onClick={() => void action(async () => setState(await window.ada.models(true)))}><Icon name="refresh" /></button></div> : <ModelPanelTabs view={view} change={changeView} busy={busy} refresh={() => void action(async () => setState(await window.ada.models(true)))} />}
      <div className="model-panel-scroll" ref={scroll}><div className="model-panel-content">
      <motion.div initial={false} animate={tabAnimation('models')} transition={tabTransition} role={onSettingsRequested ? 'region' : 'tabpanel'} id="model-panel-models" aria-labelledby={onSettingsRequested ? 'model-panel-title' : 'model-tab-models'} hidden={view !== 'models'}>
      {state && <ModelReasoning key={`reasoning:${selected}`} state={state} busy={busy} save={updateConfiguration} />}
      {state?.nativeWebSupported === true && isCodexModel(selected) && selectedRoute && <ModelWebSearch key={`web:${selected}`} checked={codexWebSearch(selectedRoute)} busy={busy}
        save={value => updateConfiguration(configuration => updateModelRoute(configuration, selected, route => ({ ...route, nativeWeb: value })))} />}
      {state && <AddOpenRouterModel state={state} busy={busy} refresh={() => action(async () => setState(await window.ada.models(true)))} add={async (id, free) => {
        await updateConfiguration(configuration => ({ ...configuration, selected: id, routes: configuration.routes.some(route => route.model === id) ? configuration.routes : [...configuration.routes, { model: id, providers: [], charging: free ? 'free' as const : 'paid' as const, providerSelection: 'automatic' as const }] }));
      }} />}
      <ModelList state={state} busy={busy} select={id => void select(id)} />
      {selected === 'openrouter/free' && <p className="model-router-detail setting-detail">OpenRouter chooses an available free model. Tool support and zero pricing are checked.</p>}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      {!isLocal && !localSetup && <div className="model-selected-actions"><button className="text-button" disabled={busy || attempt?.status === 'running' || selected === cliChoice.id && !state?.configuration.zenPolicy} onClick={() => void action(async () => setAttempt(await window.ada.testModel(selected)))}><Icon name="play" />Test selected model</button></div>}
      <ModelTestResult attempt={attempt?.model === localChoice.id ? undefined : attempt} />
      </motion.div>
      <motion.div initial={false} animate={tabAnimation('settings')} transition={tabTransition} role={onSettingsRequested ? 'region' : 'tabpanel'} id="model-panel-settings" aria-labelledby={onSettingsRequested ? 'model-panel-title' : 'model-tab-settings'} hidden={view !== 'settings'}>
      <div className="settings-layout">
      <SettingsCategories category={category} change={setCategory} />
      <div className="settings-content">
      <div role="tabpanel" id="settings-connectors" aria-labelledby="settings-tab-connectors" hidden={category !== 'connectors'}>
      {state && <ModelConnections state={state} busy={busy} setState={setState} action={action} save={updateConfiguration} />}
      </div>
      <div role="tabpanel" id="settings-plugins" aria-labelledby="settings-tab-plugins" hidden={category !== 'plugins'}><PluginLibrary visible={open && view === 'settings' && category === 'plugins'} /></div>
      <div role="tabpanel" id="settings-models" aria-labelledby="settings-tab-models" hidden={category !== 'models'}>
      {state && <LocalModelSettings key={JSON.stringify([state.configuration.local, state.configuration.localModels])} state={state} busy={busy} visible={open && view === 'settings' && category === 'models'} refresh={baseUrl => window.ada.localModels(baseUrl)}
        result={<ModelTestResult attempt={attempt?.model === localChoice.id ? attempt : undefined} />}
        testing={attempt?.status === 'running'} test={() => void action(async () => setAttempt(await window.ada.testModel(localChoice.id)))}
        save={async change => { await updateConfiguration(change); setLocalSetup(false); }} />}
      </div>
      <div role="tabpanel" id="settings-memory" aria-labelledby="settings-tab-memory" hidden={category !== 'memory'}>
      {state && <EmbeddingSettings visible={open && view === 'settings' && category === 'memory'} configuration={state.configuration} metadata={state.embeddingMetadata} busy={busy}
        onChange={embedding => updateConfiguration(configuration => ({ ...configuration, embedding }))} />}
      <DataSecuritySettings />
      <RecentThreadSettings />
      </div>
      <div role="tabpanel" id="settings-general" aria-labelledby="settings-tab-general" hidden={category !== 'general'}>
      <h3>General</h3>
      <WindowSettings autoHide={autoHide} openExpanded={openExpanded} />
      <StartupSettings />
      <ModelShortcut shortcut={shortcut} />
      <NavigationShortcutSettings />
      <PersonalSourceSettings model={selected} />
      </div>
      <div role="tabpanel" id="settings-display" aria-labelledby="settings-tab-display" hidden={category !== 'display'}><DisplaySettings /></div>
      <div role="tabpanel" id="settings-sound" aria-labelledby="settings-tab-sound" hidden={category !== 'sound'}><SoundSettings /></div>
      </div></div>
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      </motion.div>
    </div></div></Panel>}
  </>;
}
