import { useEffect, useRef, useState } from 'react';
import { embeddingCandidate, type ModelConfiguration, type ModelMetadata } from '../../../../packages/protocol/src/models.ts';
import type { IndexState } from '../../../../packages/protocol/src/retrieval.ts';
import { Icon, IconButton, InlineNotice } from './design-system/components.tsx';
import { SelectField } from './design-system/select.tsx';

export function EmbeddingSettings({ configuration, metadata, busy, visible = true, onChange }: {
  configuration: ModelConfiguration; metadata: ModelMetadata | null; busy: boolean;
  visible?: boolean;
  onChange(embedding: ModelConfiguration['embedding']): Promise<void>;
}) {
  const current = configuration.embedding;
  const [requested, setRequested] = useState<boolean | null>(null);
  const remembered = useRef(current);
  if (current) remembered.current = current;
  const [information, setInformation] = useState(metadata), [refreshing, setRefreshing] = useState(false), [metadataError, setMetadataError] = useState('');
  const metadataRequest = useRef(0);
  useEffect(() => { if (metadata) setInformation(metadata); }, [metadata]);
  useEffect(() => {
    const observedAt = Date.parse(information?.observedAt ?? '');
    if (visible && (!information || information.error || !Number.isFinite(observedAt) || Date.now() - observedAt > 5 * 60_000)) void refreshInformation();
    else setRefreshing(false);
    return () => { metadataRequest.current++; };
  }, [visible]);
  async function refreshInformation() {
    const request = ++metadataRequest.current;
    setRefreshing(true); setMetadataError('');
    try {
      const next = await window.ada.refreshEmbeddingMetadata();
      if (request !== metadataRequest.current) return;
      setInformation(next);
      if (next.error) setMetadataError('Could not refresh memory search information. Use Refresh to try again.');
      else if (!next.endpoints.some(endpoint => endpoint.price.input !== null)) setMetadataError('No priced provider is available for memory search. Use Refresh to check again.');
      else if (!current && !next.endpoints.some(endpoint => endpoint.provider === provider && endpoint.price.input !== null)) {
        const available = next.endpoints.find(endpoint => endpoint.price.input !== null);
        if (available) setProvider(available.provider);
      }
    } catch {
      if (request !== metadataRequest.current) return;
      setInformation(null); setMetadataError('Could not refresh memory search information. Use Refresh to try again.');
    } finally { if (request === metadataRequest.current) setRefreshing(false); }
  }
  const [status, setStatus] = useState<IndexState | null>(null), [error, setError] = useState('');
  const [retrying, setRetrying] = useState(false);
  const trigger = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!current || !visible) return;
    let active = true, timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try { const next = await window.ada.indexStatus(); if (active) { setStatus(next); setError(''); } }
      catch { if (active) setError('Could not load indexing progress.'); }
      if (active) timer = setTimeout(() => { void refresh(); }, 1500);
    };
    void refresh(); return () => { active = false; clearTimeout(timer); };
  }, [current?.generation, visible]);
  const [dimensions, setDimensions] = useState(current?.dimensions ?? 1536);
  const [provider, setProvider] = useState(current?.providers[0] ?? 'openai');
  const endpoint = information?.endpoints.find(endpoint => endpoint.provider === provider);
  const available = Boolean(endpoint && !information?.error && endpoint.price.input !== null && endpoint.price.input !== undefined);
  const cost = refreshing ? 'Checking search pricing…' : !information?.error && endpoint?.price.input !== null && endpoint?.price.input !== undefined
    ? `$${(endpoint.price.input * 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 4 })} / 1M input tokens` : 'Price unavailable';
  const failures = status?.generation === current?.generation ? [...status?.errors ?? [], ...status?.sources ?? [], ...status?.queryErrors ?? []] : [];
  // Source failures happen while splitting text locally. Only failed embedding requests are charged again.
  const charged = status?.generation === current?.generation && Boolean(status?.errors?.length || status?.queryErrors?.length);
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
  async function change(embedding: ModelConfiguration['embedding']) {
    setRequested(Boolean(embedding));
    try { await onChange(embedding); }
    catch { setError('Could not save memory search settings. Try again.'); }
    finally { setRequested(null); }
  }
  const apply = () => { const previous = current ?? remembered.current; void change({ model: embeddingCandidate, providers: [provider], dimensions,
    generation: previous?.model === embeddingCandidate && previous.dimensions === dimensions ? previous.generation : crypto.randomUUID() }); };
  return <section className="embedding-settings" aria-label="Memory search">
    <h3 className="settings-section-title"><Icon name="search" />Memory search</h3>
    <label className="setting-toggle"><input ref={trigger} type="checkbox" role="switch" className="ui-switch" checked={requested ?? Boolean(current)} disabled={busy || requested !== null || !current && (refreshing || !available)} aria-busy={busy || requested !== null} onChange={() => { if (current) void change(null); else apply(); }} />Find memories by meaning</label>
    <div className="embedding-price"><p className="setting-detail" role="status">{cost}</p><IconButton icon="refresh" label="Refresh memory search information" disabled={busy || refreshing} aria-busy={refreshing} onClick={() => void refreshInformation()} /></div>
    {metadataError && <InlineNotice tone="danger">{metadataError}</InlineNotice>}
    {current && status?.generation === current.generation && <p role="status">{status.running ? 'Indexing' : 'Indexed'} {status.indexed.toLocaleString()} of {status.segments.toLocaleString()} passages.</p>}
    {(error || status?.error) && <InlineNotice tone="danger">{error || status?.error}</InlineNotice>}
    {failures.length > 0 && <section className="embedding-problems" aria-label="Indexing problems"><h4>{failures.length} indexing {failures.length === 1 ? 'problem' : 'problems'}</h4>
      <div className="embedding-problem-list">{failures.map((failure, index) => <p key={index}>{failure.error}</p>)}</div>
      <button className="text-button" disabled={busy || retrying} onClick={event => void retry(event.currentTarget)}>Retry failed requests</button>
      {charged && <p>Retries create new requests with separate usage charges.</p>}
    </section>}
    <section className="embedding-advanced" aria-label="Search configuration"><h4>Search configuration</h4>
      <p className="setting-detail">{embeddingCandidate} via OpenRouter</p>
      <div className="embedding-fields">
        <SelectField label="Provider" icon="connections" value={provider} disabled={busy} onChange={setProvider}
          options={[...new Set([provider, ...(information?.endpoints.map(endpoint => endpoint.provider) ?? [])])].map(value => ({ value, label: value === 'openai' ? 'OpenAI' : value }))} />
        <SelectField label="Dimensions" icon="grid" value={String(dimensions)} disabled={busy} onChange={value => setDimensions(Number(value))}
          options={[...new Set([1536, 768, 512, dimensions])].map(value => ({ value: String(value), label: String(value) }))} />
      </div>
      {current && dimensions !== current.dimensions && <p>Changing dimensions rebuilds the index.</p>}
      {changed && <button className="text-button" disabled={busy || refreshing || !available} onClick={apply}>Apply changes</button>}
      {current && <section className="embedding-rebuild"><p className="setting-detail">Rebuilding processes all memories again, with new usage charges.</p>
        <button className="text-button" disabled={busy || refreshing || !available} onClick={() => void change({ ...current, generation: crypto.randomUUID() })}><Icon name="refresh" />Rebuild</button>
      </section>}
    </section>
  </section>;
}
