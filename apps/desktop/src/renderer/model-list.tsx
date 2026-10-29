import { useEffect, useState } from 'react';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { configuredModelChoices, cliChoice, freeRouterChoice, isCodexModel, isLocalModel, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { ModelBrandIcon } from './design-system/brand-icon.tsx';
import { panelSpring } from './design-system/disclosure.tsx';
import { modelTokenPrice, routerTokenPrice } from './model-price.ts';
import { ViewTabs } from './design-system/view-tabs.tsx';
import type { IconName } from './design-system/components.tsx';
import { SearchInput } from './design-system/search-input.tsx';

type ModelGroup = 'free' | 'subscription' | 'paid' | 'local';
const groupLabels: Record<ModelGroup, string> = { free: 'Free', subscription: 'Subscription', paid: 'Paid', local: 'Local' };
const groupIcons: Record<ModelGroup, IconName> = { free: 'gift', subscription: 'repeat', paid: 'coin', local: 'laptop' };
const modelGroup = (choice: { id: string; free: boolean }): ModelGroup => isLocalModel(choice.id) ? 'local' : isCodexModel(choice.id) ? 'subscription' : choice.free ? 'free' : 'paid';

export function ModelList({ state, busy, select }: { state?: ModelState; busy: boolean; select(id: string): void }) {
  const allChoices = configuredModelChoices(state), selected = state?.configuration.selected ?? allChoices[0]!.id;
  // One short group at a time, opening on the selected model's group.
  const selectedGroup = modelGroup(allChoices.find(choice => choice.id === selected) ?? allChoices[0]!);
  const [group, setGroup] = useState<ModelGroup>(selectedGroup);
  useEffect(() => { setGroup(selectedGroup); }, [selectedGroup]);
  const groups = (Object.keys(groupLabels) as ModelGroup[]).map(id => ({ id, count: allChoices.filter(choice => modelGroup(choice) === id).length })).filter(item => item.count);
  // Search spans every group; clearing it returns to the chosen tab.
  const [query, setQuery] = useState(''), needle = query.trim().toLowerCase();
  const modelChoices = needle ? allChoices.filter(choice => `${choice.name} ${choice.id}`.toLowerCase().includes(needle)) : allChoices.filter(choice => modelGroup(choice) === group);
  // Columns stay the same across tabs and searches.
  const scored = allChoices.some(choice => state?.catalog.some(model => model.id === choice.id && model.intelligence));
  const reduced = useReducedMotion();
  return <>
      <div className="model-filter" data-searching={Boolean(needle)}>
        {groups.length > 1 && <ViewTabs<ModelGroup> label="Model groups" filter className="model-groups" value={group} onChange={value => { setGroup(value); setQuery(''); }} options={groups.map(item => ({ id: item.id, label: groupLabels[item.id], icon: groupIcons[item.id], count: item.count }))} />}
        <SearchInput value={query} onValueChange={setQuery} placeholder="Search models" aria-label="Search models" />
      </div>
      {needle && !modelChoices.length && <p className="model-search-empty">No models match “{query.trim()}”.</p>}
      <div className="model-column-head" data-scored={scored}><span>Model</span>{scored && <span title="Artificial Analysis Intelligence Index (artificialanalysis.ai)">Index</span>}<span>Input<small>USD per 1M</small></span><span>Output<small>USD per 1M</small></span></div>
      <LayoutGroup id="model-selection"><div role="radiogroup" aria-label="Selected model" onKeyDown={event => {
        if (busy || !['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')];
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
          : (index + (['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : buttons.length - 1)) % buttons.length;
        const target = buttons[next];
        target?.focus();
        if (target?.dataset.model) select(target.dataset.model);
      }}>
        {modelChoices.map(choice => {
          const metadata = state?.catalog.find(model => model.id === choice.id);
          const route = state?.configuration.routes.find(route => route.model === choice.id);
          const shownEndpoints = metadata?.endpoints.filter(endpoint => route?.providerSelection === 'manual' ? route.providers.includes(endpoint.provider) : true) ?? [];
          const updated = metadata?.observedAt ? `Updated ${new Date(metadata.observedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : 'Pricing unavailable';
          const price = (side: 'input' | 'output') => metadata?.router ? routerTokenPrice(metadata.router.price, side) : modelTokenPrice(shownEndpoints, side);
          const inputPrice = price('input'), outputPrice = price('output');
          const unavailable = metadata?.errorCode === 'model_unavailable' || metadata?.errorCode === 'route_unavailable';
          const sharedPrice = unavailable ? 'Unavailable' : inputPrice === outputPrice && ['Not published', 'Variable'].includes(inputPrice) ? inputPrice === 'Not published' ? '—' : inputPrice : undefined;
          return <button key={choice.id} data-model={choice.id} data-scored={scored} role="radio" aria-checked={selected === choice.id} aria-disabled={busy} tabIndex={selected === choice.id ? 0 : -1} className="model-option" onClick={() => { if (!busy) select(choice.id); }}>
            {selected === choice.id && <motion.span className="model-selection" layoutId="selected" aria-hidden="true" transition={reduced ? { duration: 0 } : panelSpring} />}
            <span className="model-identity"><ModelBrandIcon model={choice.id} /><span className="model-name">{isLocalModel(choice.id) ? state?.configuration.local?.model ?? choice.name : choice.name}<small>{isLocalModel(choice.id) ? 'Local server' : isCodexModel(choice.id) ? 'Subscription' : choice.id === cliChoice.id ? 'Free via CLI' : choice.id === freeRouterChoice.id ? 'Free only' : choice.free ? 'Free' : 'Paid'}{' '}<span className="model-mobile-score">{metadata?.intelligence && `Index ${metadata.intelligence.value.toFixed(1)}`}</span></small></span></span>
            {scored && <span className="model-score" title={metadata?.router ? 'OpenRouter chooses the model for each request' : metadata?.intelligence?.benchmark ?? 'Not in the Artificial Analysis index'}>{!metadata?.router && metadata?.intelligence?.value.toFixed(1) || <span aria-label="No published score">—</span>}</span>}
            {isCodexModel(choice.id) || isLocalModel(choice.id) ? <span className="model-price model-price-combined">{isLocalModel(choice.id) ? 'No API fee' : 'Subscription'}</span> : sharedPrice ? <span className="model-price model-price-combined" title={unavailable ? metadata?.error ?? 'This model has no available provider.' : updated}>{sharedPrice}</span> : <>{(['input', 'output'] as const).map(side => <span key={side} className={`model-price model-price-${side}`} title={metadata?.router ? `OpenRouter free model routing\n${updated}` : `${shownEndpoints.map(endpoint => endpoint.provider).join(', ')}\n${updated}`}>{price(side)}</span>)}</>}
          </button>;
        })}
      </div></LayoutGroup>
      <p className="model-catalog-note">Prices use current provider metadata. A blank value means no verified price is available.</p>
  </>;
}
