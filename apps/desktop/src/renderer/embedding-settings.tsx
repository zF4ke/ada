import { useEffect, useRef, useState } from 'react';
import { embeddingCandidate, type ModelConfiguration, type ModelMetadata } from '../../../../packages/protocol/src/models.ts';
import type { IndexState } from '../../../../packages/protocol/src/retrieval.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import { SelectField } from './design-system/select.tsx';

export function EmbeddingSettings({ configuration, metadata, busy, onChange }: {
  configuration: ModelConfiguration; metadata: ModelMetadata | null; busy: boolean;
  onChange(embedding: ModelConfiguration['embedding']): void;
}) {
  const current = configuration.embedding;
  const [open, setOpen] = useState(false), [status, setStatus] = useState<IndexState | null>(null), [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open || !current) return;
    let active = true, timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try { const next = await window.ada.indexStatus(); if (active) { setStatus(next); setError(''); } }
      catch { if (active) setError('Could not load indexing progress.'); }
      if (active) timer = setTimeout(() => { void refresh(); }, 1500);
    };
    void refresh(); return () => { active = false; clearTimeout(timer); };
  }, [open, current?.generation]);
  const [dimensions, setDimensions] = useState(current?.dimensions ?? 1536);
  const [provider, setProvider] = useState(current?.providers[0] ?? 'openai');
  const endpoint = metadata?.endpoints.find(endpoint => endpoint.provider === provider);
  const cost = !metadata?.error && endpoint?.price.input !== null && endpoint?.price.input !== undefined
    ? `$${(endpoint.price.input * 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 4 })} / 1M input tokens` : 'Price unavailable';
  const failures = status?.generation === current?.generation ? [...status?.errors ?? [], ...status?.sources ?? [], ...status?.queryErrors ?? []] : [];
  async function retry(button: HTMLButtonElement) {
    const ownedFocus = document.activeElement === button;
    setRetrying(true);
    try {
      await window.ada.retryIndex();
      const next = await window.ada.indexStatus();
      if (ownedFocus && next && !next.errors.length && !next.sources.length && !next.queryErrors.length &&
          (document.activeElement === button || document.activeElement === document.body)) trigger.current?.focus();
      setStatus(next); setError('');
    } catch { setError('Could not retry indexing.'); }
    finally { setRetrying(false); }
  }
  const changed = current && (dimensions !== current.dimensions || provider !== current.providers[0]);
  const apply = () => onChange({ model: embeddingCandidate, providers: [provider], dimensions,
    generation: current?.model === embeddingCandidate && current.dimensions === dimensions ? current.generation : crypto.randomUUID() });
  return <Disclosure triggerRef={trigger} className="model-details section-card embedding-settings"
    title={<span className="section-card-title"><Icon name="spark" />Memory search<small>{current ? 'On' : 'Off'} · Find memories by meaning</small></span>}
    open={open} onOpenChange={setOpen}>
    <p className="setting-detail">{cost}</p>
    {current && status?.generation === current.generation && <p role="status">{status.running ? 'Indexing' : 'Indexed'} {status.indexed.toLocaleString()} of {status.segments.toLocaleString()} passages.</p>}
    {(error || status?.error) && <InlineNotice tone="danger">{error || status?.error}</InlineNotice>}
    {failures.length > 0 && <Disclosure className="embedding-problems" title={<span className="nested-setting-title"><Icon name="alert" />{failures.length} indexing {failures.length === 1 ? 'problem' : 'problems'}</span>}>
      <div className="embedding-problem-list">{failures.map((failure, index) => <p key={index}>{failure.error}</p>)}</div>
      <button className="text-button" disabled={busy || retrying} onClick={event => void retry(event.currentTarget)}>Retry failed requests</button>
      <p>Retries create new requests with separate usage charges.</p>
    </Disclosure>}
    <div className="embedding-actions">
      {current ? <button className="text-button" disabled={busy} onClick={() => onChange(null)}>Turn off</button>
        : <button className="text-button" disabled={busy || !endpoint || Boolean(metadata?.error)} onClick={apply}>Turn on</button>}
    </div>
    <Disclosure className="embedding-advanced" title={<span className="nested-setting-title"><Icon name="grid" />Advanced search settings</span>}>
      <p className="setting-detail">{embeddingCandidate} via OpenRouter</p>
      <div className="embedding-fields">
        <SelectField label="Provider" icon="connections" value={provider} disabled={busy} onChange={setProvider}
          options={[...new Set([provider, ...(metadata?.endpoints.map(endpoint => endpoint.provider) ?? [])])].map(value => ({ value, label: value === 'openai' ? 'OpenAI' : value }))} />
        <SelectField label="Dimensions" icon="grid" value={String(dimensions)} disabled={busy} onChange={value => setDimensions(Number(value))}
          options={[...new Set([1536, 768, 512, dimensions])].map(value => ({ value: String(value), label: String(value) }))} />
      </div>
      {current && dimensions !== current.dimensions && <p>Changing dimensions rebuilds the index.</p>}
      {changed && <button className="text-button" disabled={busy || !endpoint || Boolean(metadata?.error)} onClick={apply}>Apply changes</button>}
      {current && <Disclosure className="embedding-rebuild" title={<span className="nested-setting-title"><Icon name="refresh" />Rebuild index</span>}><p>Processes all memories again, with new usage charges.</p>
        <button className="text-button" disabled={busy || !endpoint || Boolean(metadata?.error)} onClick={() => onChange({ ...current, generation: crypto.randomUUID() })}><Icon name="refresh" />Rebuild</button>
      </Disclosure>}
    </Disclosure>
  </Disclosure>;
}
