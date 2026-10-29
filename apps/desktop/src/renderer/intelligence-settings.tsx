import { useEffect, useState } from 'react';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { ConnectionStatus } from './connection-status.tsx';
import type { IntelligenceState } from '../../../../packages/protocol/src/intelligence.ts';

/** The Artificial Analysis key that supplies model intelligence scores. */
export function IntelligenceSettings() {
  const [state, setState] = useState<IntelligenceState>(), [key, setKey] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { let current = true; void window.ada.intelligence().then(value => { if (current) setState(value); }).catch(() => { if (current) setError('Score settings are unavailable.'); }); return () => { current = false; }; }, []);
  const updated = state?.observedAt ? new Date(state.observedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : undefined;
  return <section className="search-settings provider-connection" aria-label="Intelligence scores">
    <div className="provider-heading"><Icon name="spark" /><h4>Intelligence scores</h4>{state ? <ConnectionStatus connected={state.configured} /> : <span>{error ? 'Unavailable' : 'Loading'}</span>}</div>
    <p className="setting-detail">Scores come from the <a href="https://artificialanalysis.ai/" onClick={event => { event.preventDefault(); void window.ada.openExternalLink('https://artificialanalysis.ai/'); }}>Artificial Analysis</a> Intelligence Index. Ada fetches them at most once a day and keeps the last scores. A free API key is available on their site.{updated && ` ${state!.models} models, updated ${updated}.`}</p>
    <form className="provider-connect" onSubmit={event => { event.preventDefault(); setBusy(true); setError(''); void window.ada.intelligence(key).then(value => { setState(value); setKey(''); }).catch(() => setError('Could not save the Artificial Analysis key.')).finally(() => setBusy(false)); }}>
      <label htmlFor="intelligence-key">Artificial Analysis API key</label><div><input id="intelligence-key" type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder="API key" disabled={busy} /><TextButton type="submit" icon={busy ? 'refresh' : 'key'} aria-busy={busy} disabled={busy || !key.trim()}>{busy ? 'Saving' : state?.configured ? 'Update key' : 'Connect'}</TextButton></div>
    </form>
    {(error || state?.error) && <InlineNotice tone="warning">{error || state?.error}</InlineNotice>}
  </section>;
}
