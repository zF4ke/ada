import { useEffect, useState } from 'react';
import { Disclosure } from './design-system/disclosure.tsx';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import type { WebSearchState } from '../../../../packages/protocol/src/web-search.ts';
import { ConnectionStatus } from './connection-status.tsx';
import './web-search-settings.css';

export function WebSearchSettings({ inline = false }: { inline?: boolean }) {
  const [state, setState] = useState<WebSearchState>(), [key, setKey] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { let current = true; void window.ada.webSearch().then(value => { if (current) setState(value); }).catch(() => { if (current) setError('Search settings are unavailable.'); }); return () => { current = false; }; }, []);
  const content = <>
    {!inline && <p className="search-help">Search uses your Serper credits.</p>}
    <form className="provider-connect" onSubmit={event => { event.preventDefault(); setBusy(true); setError(''); void window.ada.webSearch(key).then(value => { setState(value); setKey(''); }).catch(() => setError('Could not save the search key.')).finally(() => setBusy(false)); }}>
      <label htmlFor="search-key">Serper API key</label><div><input id="search-key" type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder="API key" disabled={busy} /><TextButton type="submit" icon={busy ? 'refresh' : 'key'} aria-busy={busy} disabled={busy || !key.trim()}>{busy ? 'Saving' : state?.configured ? 'Update key' : 'Connect'}</TextButton></div>
    </form>
    {(error || state?.error) && <InlineNotice tone="warning">{error || state?.error}</InlineNotice>}
  </>;
  return inline ? <section className="search-settings provider-connection" aria-label="Web search connection"><div className="provider-heading"><Icon name="search" /><h4>Web search</h4>{state ? <ConnectionStatus connected={state.configured} /> : <span>{error ? 'Unavailable' : 'Loading'}</span>}</div>{content}</section>
    : <Disclosure className="search-settings section-card" title={<span className="section-card-title"><Icon name="search" />Web search<small>{state?.configured ? 'Serper connected' : 'Connect a search provider'}</small></span>}>{content}</Disclosure>;
}
