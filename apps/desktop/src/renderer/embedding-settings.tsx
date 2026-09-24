import { useState } from 'react';
import { embeddingCandidate, type ModelConfiguration, type ModelMetadata } from '../../../../packages/protocol/src/models.ts';

export function EmbeddingSettings({ configuration, metadata, busy, onChange }: {
  configuration: ModelConfiguration; metadata: ModelMetadata | null; busy: boolean;
  onChange(embedding: ModelConfiguration['embedding']): void;
}) {
  const current = configuration.embedding;
  const [dimensions, setDimensions] = useState(current?.dimensions ?? 1536);
  const [provider, setProvider] = useState(current?.providers[0] ?? 'openai');
  const endpoint = metadata?.endpoints.find(endpoint => endpoint.provider === provider);
  const cost = !metadata?.error && endpoint?.price.input !== null && endpoint?.price.input !== undefined
    ? `$${(endpoint.price.input * 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 4 })} / 1M input tokens` : 'Price unavailable';
  return <details className="model-details embedding-settings"><summary>Memory indexing</summary>
    <p>Text embedding 3 small. Paid separately from chat.</p>
    <div className="embedding-fields">
      <label>Provider<select value={provider} disabled={busy} onChange={event => setProvider(event.target.value)}>
        {[...new Set([provider, ...(metadata?.endpoints.map(endpoint => endpoint.provider) ?? [])])].map(provider => <option key={provider}>{provider}</option>)}
      </select></label>
      <label>Dimensions<select value={dimensions} disabled={busy} onChange={event => setDimensions(Number(event.target.value))}>
        {[...new Set([1536, 768, 512, dimensions])].map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
    </div>
    <p>{cost}. {current ? 'Enabled' : 'Disabled'}. Changing dimensions starts a separate index.</p>
    <div className="embedding-actions">
      <button className="text-button" disabled={busy || !endpoint || Boolean(metadata?.error)} onClick={() => onChange({ model: embeddingCandidate, providers: [provider], dimensions,
        generation: current?.model === embeddingCandidate && current.dimensions === dimensions ? current.generation : crypto.randomUUID() })}>{current ? 'Apply settings' : 'Enable model'}</button>
      {current && <button className="text-button" disabled={busy} onClick={() => onChange(null)}>Disable</button>}
    </div>
  </details>;
}
