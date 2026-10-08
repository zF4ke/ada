import { codexEffortsFor, isCodexModel, isLocalModel, modelReasoningEfforts, type CodexEffort, type ModelReasoningEffort, type ModelRoute, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { SelectField } from './design-system/select.tsx';

const labels: Record<ModelReasoningEffort, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum' };
const providerDefault = 'provider-default';

export function ModelReasoning({ state, busy, save }: { state: ModelState; busy: boolean; save(configuration: ModelState['configuration']): void }) {
  const selected = state.configuration.selected;
  const route = state.configuration.routes.find(route => route.model === selected);
  if (!route || isLocalModel(selected)) return null;
  const codex = isCodexModel(selected);
  const metadata = state.catalog.find(model => model.id === selected);
  const endpoints = metadata?.endpoints.filter(endpoint => route.providers.includes(endpoint.provider)) ?? [];
  const advertised = metadata?.reasoning?.supportedEfforts;
  const supportsEffort = advertised !== undefined && endpoints.length > 0 &&
    endpoints.every(endpoint => endpoint.parameters.includes('reasoning') && endpoint.parameters.includes('reasoning_effort'));
  const efforts = modelReasoningEfforts.filter(effort => advertised === null ? ['low', 'medium', 'high'].includes(effort) : advertised?.includes(effort));
  if (!codex && (!supportsEffort || !efforts.length)) return null;
  const options = codex ? codexEffortsFor(selected).map(value => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) })) :
    [{ value: providerDefault, label: 'Provider default' }, ...efforts.map(value => ({ value, label: labels[value] }))];
  function change(value: string) {
    const { reasoningEffort: _previous, ...defaultRoute } = route!;
    const next: ModelRoute = codex ? { ...route!, effort: value as CodexEffort } : value === providerDefault ? defaultRoute : { ...route!, reasoningEffort: value as ModelReasoningEffort };
    save({ ...state.configuration, routes: state.configuration.routes.map(current => current.model === selected ? next : current) });
  }
  return <div className="model-setting"><SelectField label="Reasoning" icon="spark" disabled={busy}
    value={codex ? route.effort ?? 'medium' : route.reasoningEffort ?? providerDefault} options={options} onChange={change} /></div>;
}
