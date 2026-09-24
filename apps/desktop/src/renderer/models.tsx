import { useEffect, useRef, useState, type ReactNode } from 'react';
import { modelChoices, type ModelAttempt, type ModelEndpoint, type ModelMetadata, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { Icon, IconButton, InlineNotice } from './design-system/components.tsx';
import { BrandIcon, ModelBrandIcon } from './design-system/brand-icon.tsx';
import { EmbeddingSettings } from './embedding-settings.tsx';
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
function ModelDetails({ metadata, endpoints }: { metadata: ModelMetadata; endpoints: ModelEndpoint[] }) {
  const intelligence = metadata.intelligence;
  return <details className="model-details"><summary>Score and pricing details</summary>
    <p>{intelligence ? `${intelligence.benchmark}: reported ${intelligence.value.toFixed(1)}. Revision: ${intelligence.modelRevision}. Benchmark version: ${intelligence.version ?? 'not supplied'}. Reasoning setup: ${intelligence.reasoning ?? 'not supplied'}.` : 'No matching intelligence score is available.'}</p>
    {intelligence && <p>Reported index, not a measured score for this provider endpoint. Source: {intelligence.source}</p>}
    <p>Observed {new Date(metadata.observedAt).toLocaleString()}. Input and output prices are USD per million tokens.</p>
    {endpoints.map(endpoint => <p key={endpoint.provider}>{endpoint.provider}: {price(endpoint.price.input)} input, {price(endpoint.price.output)} output.
      {Object.entries(endpoint.price.other).map(([key, value]) => <span key={key}> {key.replaceAll('_', ' ')}: {value === null ? 'unknown or conditional' : value === 0 ? '$0' : `$${value} per provider unit`}.</span>)}</p>)}
  </details>;
}
export function ModelPicker({ connected, onOpenChange, trailing }: { connected: boolean; onOpenChange(open: boolean): void; trailing?: ReactNode }) {
  const [state, setState] = useState<ModelState>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key, setKey] = useState('');
  const [attempt, setAttempt] = useState<ModelAttempt>();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const selected = state?.configuration.selected ?? modelChoices[0].id;
  const selectedMetadata = state?.catalog.find(model => model.id === selected);
  const comparisonVersions = new Set(state?.catalog.flatMap(model => model.intelligence?.version ? [`${model.intelligence.benchmark}/${model.intelligence.version}`] : []));
  async function action(work: () => Promise<void>) {
    setBusy(true); setError('');
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message.split('Error: ').at(-1)! : 'Model settings are unavailable.'); }
    finally { setBusy(false); }
  }
  useEffect(() => { if (connected) void window.ada.models().then(setState).catch(() => undefined); }, [connected]);
  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    void action(async () => setState(await window.ada.models(true)));
  }, [open]);
  useEffect(() => {
    if (!attempt || (attempt.status !== 'running' && !attempt.accountingPending)) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try { const next = await window.ada.modelAttempt(attempt.id); if (alive && next) setAttempt(next); }
      catch { if (alive) setError('Could not refresh this response. Reopen model settings to reconnect.'); }
      if (alive) timer = setTimeout(poll, 200);
    };
    void poll(); return () => { alive = false; clearTimeout(timer); };
  }, [attempt?.id, attempt?.status, attempt?.accountingPending]);
  function toggle(value: boolean) { setOpen(value); onOpenChange(value); }
  function close() { toggle(false); trigger.current?.focus(); }
  async function select(id: string) {
    if (!state) return;
    const metadata = state.catalog.find(model => model.id === id);
    const endpoint = metadata?.endpoints[0];
    if (!endpoint && !state.configuration.routes.some(route => route.model === id)) { setError('Refresh model information before selecting this route.'); return; }
    const choice = modelChoices.find(model => model.id === id)!;
    await action(async () => {
      const current = state.configuration;
      const routes = current.routes.some(route => route.model === id) ? current.routes : [...current.routes, { model: id, providers: [endpoint!.provider], charging: choice.free ? 'free' as const : 'paid' as const }];
      setState(await window.ada.configureModels({ ...current, selected: id, routes }));
    });
  }
  return <>
    <div className="model-bar"><button ref={trigger} className="model-trigger" aria-expanded={open} aria-haspopup="dialog" onClick={() => toggle(!open)}>
      <ModelBrandIcon model={selected} compact />{modelChoices.find(model => model.id === selected)?.name ?? 'Models'}<Icon name="chevron" />
    </button>{trailing && <span className="model-bar-actions">{trailing}</span>}</div>
    {open && <div className="model-panel" ref={panel} role="dialog" aria-label="Model settings" onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); close(); }
      if (event.key === 'Tab') {
        const focusable = [...panel.current!.querySelectorAll<HTMLElement>('button:not(:disabled), input, summary, select')];
        const first = focusable[0], last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}><div className="model-panel-content">
      <div className="model-heading"><span>Models</span><div><button className="text-button" disabled={busy} onClick={() => void action(async () => setState(await window.ada.models(true)))}><Icon name="refresh" />Refresh</button><IconButton label="Close model settings" icon="close" onClick={close} /></div></div>
      <div className="model-column-head" aria-hidden="true"><span>Model</span><span>AA index</span><span>Input / output</span></div>
      <div role="radiogroup" aria-label="Selected model" onKeyDown={event => {
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        event.preventDefault(); const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(index + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length]?.focus();
      }}>
        {modelChoices.map(choice => {
          const metadata = state?.catalog.find(model => model.id === choice.id);
          const providers = state?.configuration.routes.find(route => route.model === choice.id)?.providers;
          const endpoints = eligibleEndpoints(metadata, providers);
          const stale = metadata && (metadata.error || Date.now() - Date.parse(metadata.observedAt) > 15 * 60_000);
          return <button key={choice.id} role="radio" aria-checked={selected === choice.id} className="model-option" onClick={() => void select(choice.id)}>
            <span className="model-identity"><ModelBrandIcon model={choice.id} /><span className="model-name">{choice.name}<small>{choice.free ? 'Free route' : providers ? providers.join(', ') : 'Paid, select to enable'}{stale ? ' / stale' : ''}</small></span></span>
            <span className="model-score">{metadata?.intelligence?.version && metadata.intelligence.reasoning && comparisonVersions.size === 1 ? metadata.intelligence.value.toFixed(1) : 'Not rated'}</span>
            <span className="model-price">{priceRange(endpoints, 'input')} / {priceRange(endpoints, 'output')}<small>USD / 1M tokens</small></span>
          </button>;
        })}
      </div>
      {selectedMetadata && <ModelDetails metadata={selectedMetadata} endpoints={eligibleEndpoints(selectedMetadata, state?.configuration.routes.find(route => route.model === selected)?.providers)} />}
      {state && <EmbeddingSettings configuration={state.configuration} metadata={state.embeddingMetadata} busy={busy}
        onChange={embedding => void action(async () => setState(await window.ada.configureModels({ ...state.configuration, embedding })))} />}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      <form className="model-account" onSubmit={event => { event.preventDefault(); void action(async () => { try { setState(await window.ada.connectOpenRouter(key)); } finally { setKey(''); } }); }}>
        <label htmlFor="provider-key"><BrandIcon brand="openrouter" compact />{state?.configured ? 'Replace OpenRouter API key' : 'Connect OpenRouter'}</label>
        <div><input id="provider-key" type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder="API key" /><button className="text-button" type="submit" disabled={busy || !key}><Icon name="key" />Connect</button></div>
      </form>
      {state?.configured && <div className="model-test"><button className="text-button" disabled={busy || attempt?.status === 'running'} onClick={() => void action(async () => setAttempt(await window.ada.testModel(selected)))}><Icon name="play" />Test selected model</button><span>{modelChoices.find(choice => choice.id === selected)?.free ? 'Uses the free route' : 'Uses this model’s paid route'}</span></div>}
      {attempt && <div className="model-test-output" role="status"><p>{attempt.text || attempt.error || (typeof attempt.continuation?.refusal === 'string' ? attempt.continuation.refusal : attempt.status === 'running' ? 'Connecting…' : 'No text returned.')}</p><small>{attempt.status}{attempt.error && attempt.text ? `: ${attempt.error}` : ''} / {attempt.usage.cost === null ? 'Cost unknown' : `$${attempt.usage.cost.toFixed(6)}`}</small>{attempt.status === 'running' && <button className="text-button" onClick={() => void window.ada.cancelModel(attempt.id)}><Icon name="stop" />Stop</button>}</div>}
    </div></div>}
  </>;
}
