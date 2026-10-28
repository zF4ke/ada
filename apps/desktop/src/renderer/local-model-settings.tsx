import { useEffect, useRef, useState, type ReactNode } from 'react';
import { localChoice, type LocalModelConfiguration, type LocalModelDiscovery, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { localModelDefaults, localModelSettingsFor, localModelSettingsKey, saveLocalModelSettings } from '../../../../packages/protocol/src/local-model-settings.ts';
import { loadedLocalContext, localModelRuntimeSettings } from '../../../../packages/protocol/src/local-model-runtime-settings.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { LocalModelSuggestions } from './local-model-suggestions.tsx';
import { LocalModelOptions } from './local-model-options.tsx';
import type { ModelConfigurationMutation } from './model-configuration-mutations.ts';

export function LocalModelSettings({ state, busy, save, refresh, visible, testing, test, result }: { state: ModelState; busy: boolean; visible: boolean; testing: boolean; test(): void; result?: ReactNode;
  save(change: ModelConfigurationMutation): Promise<void>; refresh(baseUrl: string): Promise<LocalModelDiscovery> }) {
  const [saving, setSaving] = useState(false), [saveError, setSaveError] = useState('');
  const pending = busy || saving;
  const [draft, setDraft] = useState<LocalModelConfiguration>(state.configuration.local ?? localModelDefaults());
  const draftProfiles = useRef(state.configuration.localModels ?? []);
  const imageOverrides = useRef(new Set([...(state.configuration.localModels ?? []), ...(state.configuration.local ? [state.configuration.local] : [])].map(localModelSettingsKey)));
  const discoveryRevision = useRef(0);
  function changeConnection(baseUrl: string, model: string) {
    draftProfiles.current = saveLocalModelSettings(draftProfiles.current, draft);
    setDraft(localModelSettingsFor(baseUrl, model, draftProfiles.current));
  }
  const normalizedUrl = (value: string) => { try { return new URL(value.trim()).href.replace(/\/$/, ''); } catch { return value.trim().replace(/\/$/, ''); } };
  const initialDetails = state.local?.baseUrl && normalizedUrl(state.local.baseUrl) === normalizedUrl(draft.baseUrl) ? state.local.details : undefined;
  const [discovery, setDiscovery] = useState({ baseUrl: normalizedUrl(draft.baseUrl), models: state.local?.models ?? [], details: initialDetails, error: state.local?.error ?? '', checked: false });
  const [searching, setSearching] = useState(false);
  const currentDiscovery = discovery.baseUrl === normalizedUrl(draft.baseUrl) ? discovery : undefined;
  const info = currentDiscovery?.details?.find(model => model.id === draft.model);
  const loadedContext = loadedLocalContext(info);
  const effectiveDraft = localModelRuntimeSettings(draft, info, imageOverrides.current.has(localModelSettingsKey(draft)));
  const saved = state.configuration.local && localModelRuntimeSettings(state.configuration.local, info, true);
  const sameModel = Boolean(saved && localModelSettingsKey(saved) === localModelSettingsKey(effectiveDraft));
  const changed = !saved || !sameModel || saved.contextLength !== effectiveDraft.contextLength || saved.maxOutputTokens !== effectiveDraft.maxOutputTokens
    || saved.images !== effectiveDraft.images || (saved.generationProfile ?? 'server') !== (effectiveDraft.generationProfile ?? 'server');
  const active = sameModel && state.configuration.selected === localChoice.id;
  useEffect(() => {
    if (!visible) return;
    try { const url = new URL(draft.baseUrl); if (url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname)) void findModels(); }
    catch { /* The owner can finish entering the endpoint before using Find models. */ }
  }, [visible]);
  async function findModels() {
    const revision = ++discoveryRevision.current;
    const baseUrl = normalizedUrl(draft.baseUrl);
    setSearching(true);
    setDiscovery(previous => previous.baseUrl === baseUrl ? { ...previous, error: '', checked: false } : { baseUrl, models: [], details: undefined, error: '', checked: false });
    try {
      const result = await refresh(baseUrl);
      if (result.details && (!result.baseUrl || normalizedUrl(result.baseUrl) !== baseUrl)) throw new Error('The runtime returned models for a different server.');
      if (revision === discoveryRevision.current) setDiscovery({ ...result, details: result.details, baseUrl, error: '', checked: true });
    }
    catch (failure) { if (revision === discoveryRevision.current) setDiscovery({ baseUrl, models: [], details: undefined, error: failure instanceof Error ? failure.message.split('Error: ').at(-1)! : 'Could not find models on this server.', checked: false }); }
    finally { if (revision === discoveryRevision.current) setSearching(false); }
  }
  return <section className="local-model-settings" aria-label="Local model connection">
    <div className="model-section-heading"><h3>Local models</h3><button className="text-button" disabled={busy || searching || !draft.baseUrl.trim()} aria-busy={searching} onClick={() => void findModels()}><Icon name="refresh" />{searching ? 'Finding models...' : 'Find models'}</button></div>
    <form className="local-model-form" onSubmit={event => {
      event.preventDefault(); if (pending) return; setSaving(true); setSaveError('');
      void save(configuration => ({ ...configuration, local: effectiveDraft,
        localModels: saveLocalModelSettings(configuration.localModels ?? [], effectiveDraft), selected: localChoice.id,
        routes: [...configuration.routes.filter(route => route.model !== localChoice.id), { ...configuration.routes.find(route => route.model === localChoice.id), model: localChoice.id, providers: ['local'], charging: 'local' }] }))
        .catch(() => setSaveError('Could not save this model. Your changes are still here.')).finally(() => setSaving(false));
    }}>
      <label>Server URL<input value={draft.baseUrl} disabled={pending} onChange={event => changeConnection(event.target.value, draft.model)} spellCheck={false} /></label>
      <label>Model ID<input value={draft.model} disabled={pending} onChange={event => changeConnection(draft.baseUrl, event.target.value)} spellCheck={false} autoComplete="off" /></label>
      {currentDiscovery?.models.length ? <LocalModelSuggestions discovery={currentDiscovery} busy={pending} select={model => changeConnection(draft.baseUrl, model)} /> : currentDiscovery?.error ? <InlineNotice tone="danger">{currentDiscovery.error}</InlineNotice> : currentDiscovery?.checked && <p className="setting-detail">This server reported no models.</p>}
      {info?.tools === false && <InlineNotice tone="warning">This model does not advertise tool support. Load a model with tool support to use Ada's tools.</InlineNotice>}
      <LocalModelOptions configuration={effectiveDraft} loadedContext={loadedContext !== undefined} busy={pending} change={update => {
        if ('images' in update) imageOverrides.current.add(localModelSettingsKey(draft));
        setDraft({ ...draft, ...update });
      }} />
      <div className="local-model-actions">{(!active || changed) && <button className="text-button" type="submit" disabled={pending || !draft.model.trim()} aria-busy={saving}><Icon name="model" />{active ? 'Save changes' : 'Use model'}</button>}
        <button className="text-button" type="button" disabled={pending || testing || !active || changed} title={!active || changed ? 'Save this model before testing.' : undefined} onClick={test}><Icon name="play" />{testing ? 'Testing model...' : 'Test model'}</button></div>
      {saveError && <InlineNotice tone="danger">{saveError}</InlineNotice>}
    </form>
    {result}
  </section>;
}
