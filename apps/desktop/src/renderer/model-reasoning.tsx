import { useState } from 'react';
import { codexEffortsFor, isCodexModel, isLocalModel, modelReasoningEffortsFor, type CodexEffort, type ModelReasoningEffort, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';
import { modelConfigurationError, updateModelRoute, type ModelConfigurationMutation } from './model-configuration-mutations.ts';

const labels: Record<ModelReasoningEffort, string> = { none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Maximum' };
const providerDefault = 'provider-default';
const tierLabels: Record<string, string> = { 'provider-default': 'Default', none: 'Off', minimal: 'Min', low: 'Low', medium: 'Med', high: 'High', xhigh: 'X-high', max: 'Max', ultra: 'Ultra' };

export function ModelReasoning({ state, busy, save }: { state: ModelState; busy: boolean; save(change: ModelConfigurationMutation): Promise<void> }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState('');
  const selected = state.configuration.selected;
  const route = state.configuration.routes.find(route => route.model === selected);
  if (!route || isLocalModel(selected)) return null;
  const codex = isCodexModel(selected);
  const metadata = state.catalog.find(model => model.id === selected);
  const efforts = modelReasoningEffortsFor(metadata, route);
  if (!codex && !efforts.length) return null;
  const options = codex ? codexEffortsFor(selected, metadata).map(value => ({ value, label: value.charAt(0).toUpperCase() + value.slice(1) })) :
    [{ value: providerDefault, label: 'Provider default' }, ...efforts.map(value => ({ value, label: labels[value] }))];
  const selectedTier = codex ? route.effort ?? 'medium' : route.reasoningEffort ?? providerDefault;
  function change(value: string) {
    if (busy || saving || value === selectedTier) return;
    setSaving(true); setError('');
    void save(configuration => updateModelRoute(configuration, selected, current => {
      const { reasoningEffort: _previous, ...defaultRoute } = current;
      return codex ? { ...current, effort: value as CodexEffort } : value === providerDefault ? defaultRoute : { ...current, reasoningEffort: value as ModelReasoningEffort };
    })).catch(error => setError(modelConfigurationError(error, 'Could not save reasoning. Try again.'))).finally(() => setSaving(false));
  }
  return <div className="model-reasoning" aria-busy={busy || saving}><span className="model-reasoning-label"><Icon name="spark" />Reasoning</span>
    <ViewTabs label="Reasoning tiers" value={selectedTier} disabled={busy || saving} filter className="reasoning-tiers" options={options.map(option => ({ id: option.value, label: tierLabels[option.value] ?? option.label, description: option.label }))} onChange={change} />
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
  </div>;
}
