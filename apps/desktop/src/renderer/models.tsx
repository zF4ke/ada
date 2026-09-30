import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { allModelChoices as modelChoices, zenChoice, cliChoice, isCodexModel, codexEffortsFor, type CodexEffort, type ModelAttempt, type ModelEndpoint, type ModelMetadata, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { BrandIcon, ModelBrandIcon } from './design-system/brand-icon.tsx';
import { EmbeddingSettings } from './embedding-settings.tsx';
import { Disclosure, panelSpring } from './design-system/disclosure.tsx';
import { Panel } from './design-system/panel.tsx';
import { SelectField } from './design-system/select.tsx';
import { selectModelRoute } from './model-selection.ts';
import { WebSearchSettings } from './web-search-settings.tsx';
import './models.css';

const price = (value: number | null) => value === null ? 'Unknown' : value === 0 ? '$0' : `$${(value * 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
function eligibleEndpoints(metadata?: ModelMetadata, configured?: string[]) {
  return metadata?.endpoints.filter(endpoint => !configured || configured.includes(endpoint.provider)) ?? [];
}
function priceRange(endpoints: ModelEndpoint[], side: 'input' | 'output') {
  if (endpoints.some(endpoint => 'overrides' in endpoint.price.other)) return 'Variable';
  if (!endpoints.length || endpoints.some(endpoint => endpoint.price[side] === null)) return 'Unknown';
  const values = endpoints.map(endpoint => endpoint.price[side]!);
  const min = Math.min(...values), max = Math.max(...values);
  return min === max ? price(min) : `${price(min)}–${price(max)}`;
}
function modelPrice(endpoints: ModelEndpoint[]) {
  const input = priceRange(endpoints, 'input'), output = priceRange(endpoints, 'output');
  return input === 'Unknown' && output === 'Unknown' ? 'Unavailable' : `${input} / ${output}`;
}
export function ModelPicker({ connected, onOpenChange, trailing, closeRevision = 0, shortcut }: { closeRevision?: number; connected: boolean; onOpenChange(open: boolean): void; trailing?: ReactNode; shortcut?: string }) {
  const [state, setState] = useState<ModelState>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key, setKey] = useState('');
  const [acceptedPolicy, setAcceptedPolicy] = useState('');
  const [pendingPolicy, setPendingPolicy] = useState<boolean>();
  const [attempt, setAttempt] = useState<ModelAttempt>();
  const [recording, setRecording] = useState(false);
  const [shortcutError, setShortcutError] = useState('');
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const openRef = useRef(false);
  const selected = state?.configuration.selected ?? modelChoices[0].id;
  const isZen = selected === zenChoice.id;
  const isCli = selected === cliChoice.id;
  const isCodex = isCodexModel(selected);
  const selectedRoute = state?.configuration.routes.find(route => route.model === selected);
  const connector = isCodex ? 'Codex' : isZen || isCli ? 'Zen' : 'OpenRouter';
  const accountConfigured = state?.connections?.[isCodex ? 'codex' : isZen || isCli ? 'zen' : 'openrouter'] ?? state?.configured;
  const accepted = Boolean(state?.zenPolicy && (acceptedPolicy === state.zenPolicy.revision || state.configuration.zenPolicy === state.zenPolicy.revision));
  async function action(work: () => Promise<void>) {
    setBusy(true); setError('');
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message.split('Error: ').at(-1)! : 'Model settings are unavailable.'); }
    finally { setBusy(false); }
  }
  useEffect(() => {
    if (!connected) return;
    let alive = true, timer: ReturnType<typeof setTimeout>;
    async function load() {
      try { const next = await window.ada.models(); if (alive) setState(next); }
      catch { if (alive) timer = setTimeout(() => void load(), 1500); }
    }
    void load();
    return () => { alive = false; clearTimeout(timer); };
  }, [connected]);
  useEffect(() => { setKey(''); }, [isZen, isCli]);
  useEffect(() => { toggle(false); }, [closeRevision]);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    void action(async () => setState(await window.ada.models(true)));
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
  function toggle(value: boolean) { openRef.current = value; setOpen(value); if (value) onOpenChange(true); }
  function close() { toggle(false); trigger.current?.focus(); }
  async function select(id: string) {
    if (!state || busy) return;
    await action(async () => {
      const result = await selectModelRoute(state, id, () => window.ada.models(true), configuration => window.ada.configureModels(configuration));
      setState(result.state);
      if (result.error) setError(result.error);
    });
  }
  function recordShortcut(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (!recording) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { setRecording(false); setShortcutError(''); return; }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key) || event.repeat) return;
    const key = event.code === 'Space' ? 'Space' : /^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : /^Digit[0-9]$/.test(event.code) ? event.code.slice(5) : /^F(?:[1-9]|1[0-2])$/.test(event.code) ? event.code : '';
    if (event.metaKey) { setShortcutError('Windows-key shortcuts are reserved by Windows. Use Ctrl or Alt.'); return; }
    if (!key || !(event.ctrlKey || event.altKey)) { setShortcutError('Use Ctrl or Alt with a letter, number, Space, or F key.'); return; }
    const accelerator = `${event.ctrlKey ? 'Control+' : ''}${event.altKey ? 'Alt+' : ''}${event.metaKey ? 'Super+' : ''}${event.shiftKey ? 'Shift+' : ''}${key}`;
    void action(async () => {
      try { await window.ada.setShortcut(accelerator); setRecording(false); setShortcutError(''); }
      catch (failure) { setShortcutError(failure instanceof Error ? failure.message.split('Error: ').at(-1)! : 'Could not save that shortcut.'); }
    });
  }
  return <>
    <div className="model-bar"><button ref={trigger} className="model-trigger" disabled={!state} aria-busy={!state} aria-expanded={open} aria-haspopup="dialog" onClick={() => toggle(!open)}>
      {state ? <><ModelBrandIcon model={selected} compact />{modelChoices.find(model => model.id === selected)?.name ?? 'Models'}<Icon name="chevron" /></> : connected ? <><span className="loading-dot" aria-hidden="true" /><span role="status">Loading models…</span></> : null}
    </button>{trailing && <span className="model-bar-actions" onClick={() => toggle(false)}>{trailing}</span>}</div>
    <AnimatePresence onExitComplete={() => { if (!openRef.current) onOpenChange(false); }}>
    {open && <Panel key="models" className="model-panel" ref={panel} role="dialog" aria-label="Model settings"><div className="model-panel-content">
      <div className="model-column-head"><span>Model</span><span title="Artificial Analysis intelligence index, reported by OpenRouter">Intelligence</span><span title="Input and output prices in USD per million tokens">Input / output<small>USD per 1M tokens</small></span></div>
      <LayoutGroup id="model-selection"><div role="radiogroup" aria-label="Selected model" onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault(); const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
      }}>
        {modelChoices.map(choice => {
          const metadata = state?.catalog.find(model => model.id === choice.id);
          const providers = state?.configuration.routes.find(route => route.model === choice.id)?.providers;
          const endpoints = eligibleEndpoints(metadata, providers);
          const shownEndpoints = endpoints;
          const updated = metadata?.observedAt ? `Updated ${new Date(metadata.observedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : 'Pricing unavailable';
          return <button key={choice.id} role="radio" aria-checked={selected === choice.id} aria-disabled={busy} className="model-option" onClick={() => void select(choice.id)}>
            {selected === choice.id && <motion.span className="model-selection" layoutId="selected" aria-hidden="true" transition={reduced ? { duration: 0 } : panelSpring} />}
            <span className="model-identity"><ModelBrandIcon model={choice.id} /><span className="model-name">{choice.name}<small>{isCodexModel(choice.id) ? 'Subscription' : choice.id === cliChoice.id ? 'Free via CLI' : choice.free ? 'Free' : 'Paid'}<span className="model-mobile-score"> · Index {metadata?.intelligence?.value.toFixed(1) ?? '—'}</span></small></span></span>
            <span className="model-score" title={metadata?.intelligence?.benchmark ?? 'No score published'}>{metadata?.intelligence?.value.toFixed(1) ?? '—'}</span>
            <span className="model-price" title={`${shownEndpoints.map(endpoint => endpoint.provider).join(', ')}${shownEndpoints.length ? '\n' : ''}${updated}`}>{isCodexModel(choice.id) ? 'Subscription' : modelPrice(shownEndpoints)}</span>
          </button>;
        })}
      </div></LayoutGroup>
      {isCodex && state && <div className="model-setting"><SelectField label="Reasoning" icon="spark" value={selectedRoute?.effort ?? 'medium'} disabled={busy}
        options={codexEffortsFor(selected).map(value => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1), icon: 'spark' as const }))}
        onChange={value => void action(async () => setState(await window.ada.configureModels({ ...state.configuration,
          routes: state.configuration.routes.map(route => route.model === selected ? { ...route, effort: value as CodexEffort } : route) })))} /></div>}
      {state && <EmbeddingSettings configuration={state.configuration} metadata={state.embeddingMetadata} busy={busy}
        onChange={embedding => void action(async () => setState(await window.ada.configureModels({ ...state.configuration, embedding })))} />}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      <Disclosure key={connector} className="model-details section-card model-connection" title={<span className="section-card-title"><BrandIcon brand={isCodex ? 'openai' : isZen || isCli ? 'opencode' : 'openrouter'} compact />{connector} connection<small>{accountConfigured ? 'Connected' : 'Connect your account'}</small></span>} defaultOpen={!accountConfigured}>
      {isCodex && <div className="model-test"><span>{state?.codex?.error ?? (accountConfigured ? `Connected${state?.codex?.usedPercent == null ? '' : ` / ${state.codex.usedPercent}% of current allowance used`}` : 'Sign in through the Codex app or CLI.')}</span><button className="text-button" disabled={busy} onClick={() => void action(async () => setState(await window.ada.models(true)))}><Icon name="refresh" />Check connection</button></div>}
      {isZen && state?.configuration.zenCharge && <InlineNotice tone="danger"><span>Zen reported a ${state.configuration.zenCharge.cost} charge. Requests are paused.</span><button className="text-button" disabled={busy} onClick={() => void action(async () => setState(await window.ada.reviewZenCharge()))}>Resume after billing review</button></InlineNotice>}
      {isCli && <InlineNotice tone="warning"><span>Experimental. OpenCode may use its own tools outside Ada’s controls. Use an API route for sensitive work.</span></InlineNotice>}
      {!isCodex && <form className="model-account" onSubmit={event => { event.preventDefault(); void action(async () => { try { setState(isZen || isCli ? await window.ada.connectZen(key, state!.zenPolicy!.revision) : await window.ada.connectOpenRouter(key)); } finally { setKey(''); } }); }}>
        <label className="sr-only" htmlFor="provider-key">{connector} API key</label>
        {(isZen || isCli) && <label className="data-use"><input type="checkbox" checked={pendingPolicy ?? accepted} disabled={busy || !state?.zenPolicy} onChange={event => {
          const revision = event.target.checked ? state!.zenPolicy!.revision : '';
          if (accountConfigured) { setPendingPolicy(Boolean(revision)); void action(async () => { try { setState(await window.ada.configureModels({ ...state!.configuration, zenPolicy: revision || undefined })); setAcceptedPolicy(''); } finally { setPendingPolicy(undefined); } }); }
          else setAcceptedPolicy(revision);
        }} /><span>Allow Meta to train on prompts and replies</span></label>}
        <div><input id="provider-key" type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder="API key" /><button className="text-button" type="submit" disabled={busy || !key || (isZen || isCli) && !accepted}><Icon name="key" />{accountConfigured ? 'Update key' : 'Connect'}</button></div>
      </form>}
      {(isZen || isCli) && <Disclosure className="connection-policy" title="Data use and availability">{state?.zenPolicy ? <><p>Published free for a limited time. Remaining quota and the end date are not supplied.</p><p>Pricing is checked before each request. Zen does not document a zero-spend cap for this route.</p><p className="policy-original">{state.zenPolicy.text}</p></> : <p>Refresh to check the current offer and data use.</p>}</Disclosure>}
      {accountConfigured && <div className="model-test"><button className="text-button" disabled={busy || attempt?.status === 'running' || (isZen || isCli) && !accepted} onClick={() => void action(async () => setAttempt(await window.ada.testModel(selected)))}><Icon name="play" />Test selected model</button></div>}
      </Disclosure>
      {attempt && <div className="model-test-output model-test-result" role="status"><p>{attempt.text || attempt.error || (typeof attempt.continuation?.refusal === 'string' ? attempt.continuation.refusal : attempt.status === 'running' ? 'Connecting…' : 'No text returned.')}</p><small>{modelChoices.find(choice => choice.id === attempt.model)?.name} / {attempt.status}{attempt.error && attempt.text ? `: ${attempt.error}` : ''} / {isCodexModel(attempt.model) ? 'Subscription' : attempt.usage.cost === null ? 'Cost unknown' : `$${attempt.usage.cost.toFixed(6)}`}</small>{attempt.status === 'running' && <button className="text-button" onClick={() => void window.ada.cancelModel(attempt.id)}><Icon name="stop" />Stop</button>}</div>}
      <WebSearchSettings />
      <section className="model-shortcut section-card"><span className="section-card-title"><Icon name="key" />Keyboard shortcut<small>Open Ada from anywhere</small></span><button className="text-button" type="button" aria-label="Record shortcut to open Ada" aria-pressed={recording}
        onClick={() => { setRecording(true); setShortcutError(''); }} onKeyDown={recordShortcut}>{recording ? 'Press shortcut…' : (shortcut ?? 'Ctrl+Shift+Space').replaceAll('Control+', 'Ctrl+').replaceAll('Super+', 'Win+')}</button>
        {recording && <p className="shortcut-help">Press Escape to cancel.</p>}
        {shortcutError && <InlineNotice tone="warning">{shortcutError}</InlineNotice>}
      </section>
    </div></Panel>}
    </AnimatePresence>
  </>;
}
