import { codexEffortsFor, isCodexModel, isLocalModel, modelReasoningEffortsFor, type CodexEffort, type ModelReasoningEffort, type ModelRoute, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { Icon } from './design-system/components.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';

const labels: Record<ModelReasoningEffort, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum' };
const providerDefault = 'provider-default';
const tierLabels: Record<string, string> = { 'provider-default': 'Default', none: 'Off', minimal: 'Min', low: 'Low', medium: 'Med', high: 'High', xhigh: 'X-high', max: 'Max', ultra: 'Ultra' };

export function ModelReasoning({ state, busy, save }: { state: ModelState; busy: boolean; save(configuration: ModelState['configuration']): void }) {
  const selected = state.configuration.selected;
  const route = state.configuration.routes.find(route => route.model === selected);
  if (!route || isLocalModel(selected)) return null;
  const codex = isCodexModel(selected);
  const metadata = state.catalog.find(model => model.id === selected);
  const efforts = modelReasoningEffortsFor(metadata, route);
  if (!codex && !efforts.length) return null;
  const options = codex ? codexEffortsFor(selected).map(value => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) })) :
    [{ value: providerDefault, label: 'Provider default' }, ...efforts.map(value => ({ value, label: labels[value] }))];
  const selectedTier = codex ? route.effort ?? 'medium' : route.reasoningEffort ?? providerDefault;
  function change(value: string) {
    if (busy || value === selectedTier) return;
    const { reasoningEffort: _previous, ...defaultRoute } = route!;
    const next: ModelRoute = codex ? { ...route!, effort: value as CodexEffort } : value === providerDefault ? defaultRoute : { ...route!, reasoningEffort: value as ModelReasoningEffort };
    save({ ...state.configuration, routes: state.configuration.routes.map(current => current.model === selected ? next : current) });
  }
  return <div className="model-reasoning" aria-busy={busy}><span className="model-reasoning-label"><Icon name="spark" />Reasoning</span>
    <ViewTabs label="Reasoning tiers" value={selectedTier} disabled={busy} filter className="reasoning-tiers" options={options.map(option => ({ id: option.value, label: tierLabels[option.value] ?? option.label, description: option.label }))} onChange={change} />
  </div>;
}
