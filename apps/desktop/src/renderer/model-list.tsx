import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { configuredModelChoices, cliChoice, isCodexModel, isLocalModel, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { ModelBrandIcon } from './design-system/brand-icon.tsx';
import { panelSpring } from './design-system/disclosure.tsx';
import { modelTokenPrice, routerTokenPrice } from './model-price.ts';

export function ModelList({ state, busy, select }: { state?: ModelState; busy: boolean; select(id: string): void }) {
  const modelChoices = configuredModelChoices(state), selected = state?.configuration.selected ?? modelChoices[0]!.id;
  const scored = modelChoices.some(choice => state?.catalog.some(model => model.id === choice.id && model.intelligence));
  const reduced = useReducedMotion();
  return <>
      <div className="model-column-head" data-scored={scored}><span>Model</span>{scored && <span title="Artificial Analysis intelligence index, reported by OpenRouter">Index</span>}<span>Input<small>USD per 1M</small></span><span>Output<small>USD per 1M</small></span></div>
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
            <span className="model-identity"><ModelBrandIcon model={choice.id} /><span className="model-name">{isLocalModel(choice.id) ? state?.configuration.local?.model ?? choice.name : choice.name}<small>{isLocalModel(choice.id) ? 'Local server' : isCodexModel(choice.id) ? 'Subscription' : choice.id === cliChoice.id ? 'Free via CLI' : choice.free ? 'Free only' : 'Paid'}{' '}<span className="model-mobile-score">{metadata?.intelligence && `Index ${metadata.intelligence.value.toFixed(1)}`}</span></small></span></span>
            {scored && <span className="model-score" title={metadata?.router ? 'OpenRouter chooses the model for each request' : metadata?.intelligence?.benchmark ?? 'No score published'}>{!metadata?.router && metadata?.intelligence?.value.toFixed(1) || <span aria-label="No published score">—</span>}</span>}
            {isCodexModel(choice.id) || isLocalModel(choice.id) ? <span className="model-price model-price-combined">{isLocalModel(choice.id) ? 'No API fee' : 'Subscription'}</span> : sharedPrice ? <span className="model-price model-price-combined" title={unavailable ? metadata?.error ?? 'This model has no available provider.' : updated}>{sharedPrice}</span> : <>{(['input', 'output'] as const).map(side => <span key={side} className={`model-price model-price-${side}`} title={metadata?.router ? `OpenRouter free model routing\n${updated}` : `${shownEndpoints.map(endpoint => endpoint.provider).join(', ')}\n${updated}`}>{price(side)}</span>)}</>}
          </button>;
        })}
      </div></LayoutGroup>
      <p className="model-catalog-note">Prices use current provider metadata. A blank value means no verified price is available.</p>
  </>;
}
