import { useEffect, useState } from 'react';
import { Disclosure } from './design-system/disclosure.tsx';
import { Icon, InlineNotice } from './design-system/components.tsx';
import type { WebSearchState } from '../../../../packages/protocol/src/web-search.ts';

export function WebSearchSettings() {
  const [state, setState] = useState<WebSearchState>(), [key, setKey] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { let current = true; void window.ada.webSearch().then(value => { if (current) setState(value); }).catch(() => { if (current) setError('Search settings are unavailable.'); }); return () => { current = false; }; }, []);
  return <Disclosure className="search-settings section-card" title={<span className="section-card-title"><Icon name="search" />Web search<small>{state?.configured ? 'Serper connected' : 'Connect a search provider'}</small></span>}>
    <p>Search queries go to Serper. Requests use your provider credits.</p>
    <form className="provider-connect" onSubmit={event => { event.preventDefault(); setBusy(true); setError(''); void window.ada.webSearch(key).then(value => { setState(value); setKey(''); }).catch(() => setError('Could not save the search key.')).finally(() => setBusy(false)); }}>
      <label htmlFor="search-key">Serper API key</label><div><input id="search-key" type="password" autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder="API key" /><button className="text-button" disabled={busy || !key}><Icon name="key" />{state?.configured ? 'Update key' : 'Connect'}</button></div>
    </form>
    {(error || state?.error) && <InlineNotice tone="warning">{error || state?.error}</InlineNotice>}
  </Disclosure>;
}
