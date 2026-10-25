import { useState } from 'react';
import { isOpenRouterModel, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { Dialog } from './design-system/dialog.tsx';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { SearchInput } from './design-system/search-input.tsx';
import { routerTokenPrice } from './model-price.ts';

export function AddOpenRouterModel({ state, busy, refresh, add }: {
  state: ModelState; busy: boolean; refresh(): Promise<void>; add(id: string, free: boolean): Promise<void>;
}) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [pending, setPending] = useState(false), [error, setError] = useState('');
  const models = state.openRouterModels ?? [], search = query.trim().toLowerCase();
  const matches = models.filter(model => !search || `${model.name} ${model.id}`.toLowerCase().includes(search));
  const exact = models.find(model => model.id === query.trim());
  async function choose(id: string, free: boolean) {
    setPending(true); setError('');
    try { await add(id, free); setOpen(false); }
    catch (failure) { setError(failure instanceof Error ? failure.message.split('Error: ').at(-1)! : 'Could not add this model.'); }
    finally { setPending(false); }
  }
  return <><TextButton icon="plus" className="model-add" disabled={busy} onClick={() => { setOpen(true); if (!models.length) void refresh(); }}>Add OpenRouter model</TextButton>
    {open && <Dialog title="Add OpenRouter model" closeDisabled={pending} onClose={() => setOpen(false)}><div className="openrouter-models">
      <SearchInput aria-label="Search OpenRouter models or enter an ID" placeholder="Search models or paste provider/model-id…" value={query} onValueChange={setQuery} />
      <div className="openrouter-model-list" aria-label="OpenRouter models" aria-busy={busy || pending}>
        {matches.slice(0, 60).map(model => {
          const added = state.configuration.routes.some(route => route.model === model.id);
          return <button key={model.id} disabled={busy || pending} onClick={() => void choose(model.id, model.free)}><span><strong>{model.name}</strong><small>{model.id}</small></span><span>{added ? <Icon name="check" /> : model.free ? 'Free only' : `${routerTokenPrice(model.price, 'input')} / ${routerTokenPrice(model.price, 'output')}`}</span></button>;
        })}
        {!matches.length && <p>{busy ? 'Loading models…' : models.length ? 'No matching models.' : 'The catalog is unavailable. Retry or enter an exact model ID.'}</p>}
      </div>
      <p className="setting-detail">Prices are USD per million input / output tokens. Ada checks available providers and capabilities before use.</p>
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      <footer><TextButton icon="refresh" disabled={busy || pending} onClick={() => void refresh()}>Refresh</TextButton><TextButton className="dialog-primary" disabled={busy || pending || !isOpenRouterModel(query.trim())} onClick={() => void choose(query.trim(), exact?.free ?? false)}>{pending ? 'Adding…' : 'Add model ID'}</TextButton></footer>
    </div></Dialog>}
  </>;
}
