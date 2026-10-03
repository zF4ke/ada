import { useEffect, useId, useRef, useState } from 'react';
import { localChoice, type LocalModelConfiguration, type LocalModelDiscovery, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { localGenerationProfiles } from '../../../../packages/protocol/src/local-generation.ts';
import { localModelDefaults, localModelLimits, localModelSettingsFor, localModelSettingsKey, saveLocalModelSettings } from '../../../../packages/protocol/src/local-model-settings.ts';
import { loadedLocalContext, localModelRuntimeSettings } from '../../../../packages/protocol/src/local-model-runtime-settings.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';

export function LocalModelSettings({ state, busy, save, refresh, visible }: { state: ModelState; busy: boolean; visible: boolean;
  save(configuration: ModelState['configuration']): void; refresh(baseUrl: string): Promise<LocalModelDiscovery> }) {
  const [draft, setDraft] = useState<LocalModelConfiguration>(state.configuration.local ?? localModelDefaults());
  const draftProfiles = useRef(state.configuration.localModels ?? []);
  const imageOverrides = useRef(new Set([...(state.configuration.localModels ?? []), ...(state.configuration.local ? [state.configuration.local] : [])].map(localModelSettingsKey)));
  const discoveryRevision = useRef(0);
  const generationGroup = useId();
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
    <div className="model-section-heading"><span>Local server</span><button className="text-button" disabled={busy || searching || !draft.baseUrl.trim()} aria-busy={searching} onClick={() => void findModels()}><Icon name="refresh" />{searching ? 'Finding models...' : 'Find models'}</button></div>
    <form className="local-model-form" onSubmit={event => { event.preventDefault(); save({ ...state.configuration, local: effectiveDraft,
      localModels: saveLocalModelSettings(state.configuration.localModels ?? [], effectiveDraft), selected: localChoice.id,
      routes: [...state.configuration.routes.filter(route => route.model !== localChoice.id), { model: localChoice.id, providers: ['local'], charging: 'local' }] }); }}>
      <label>Server URL<input value={draft.baseUrl} disabled={busy} onChange={event => changeConnection(event.target.value, draft.model)} spellCheck={false} /></label>
      <label>Model ID<input value={draft.model} disabled={busy} onChange={event => changeConnection(draft.baseUrl, event.target.value)} spellCheck={false} autoComplete="off" /></label>
      {currentDiscovery?.models.length ? <div className="local-model-suggestions">{currentDiscovery.models.map(model => { const detail = currentDiscovery.details?.find(info => info.id === model); return <button key={model} type="button" className="text-button" title={model} disabled={busy} onClick={() => changeConnection(draft.baseUrl, model)}>{detail?.name ?? model}{detail?.quantization ? ` ${detail.quantization}` : ''}</button>; })}</div> : currentDiscovery?.error ? <InlineNotice tone="danger">{currentDiscovery.error}</InlineNotice> : currentDiscovery?.checked && <p className="setting-detail">This server reported no models.</p>}
      {info?.tools === false && <InlineNotice tone="warning">This model does not advertise tool support. Load a model with tool support to use Ada's tools.</InlineNotice>}
      <fieldset className="local-generation" disabled={busy}><legend>Generation</legend><div className="local-generation-options">
        {localGenerationProfiles.map(({ id: profile, label }) => <label key={profile}>
          <input type="radio" name={generationGroup} value={profile} checked={(draft.generationProfile ?? 'server') === profile}
            onChange={() => setDraft({ ...draft, generationProfile: profile })} />{label}
        </label>)}
      </div></fieldset>
      <Disclosure title="Context and images">
        <div className="local-token-limits"><label>Loaded context tokens<input type="number" min={localModelLimits.minContext} max={localModelLimits.maxContext} value={effectiveDraft.contextLength} readOnly={loadedContext !== undefined} disabled={busy} onChange={event => setDraft({ ...draft, contextLength: Number(event.target.value) })} /></label>
          <label>Maximum output tokens<input type="number" min={localModelLimits.minOutput} max={effectiveDraft.contextLength - 1} value={draft.maxOutputTokens} disabled={busy} onChange={event => setDraft({ ...draft, maxOutputTokens: Number(event.target.value) })} /></label></div>
        <p className="setting-detail">{loadedContext !== undefined ? 'Read from the loaded runtime. Reload the model there to change context.' : 'Match the context loaded in your runtime. More context uses more GPU memory.'}</p>
        {draft.maxOutputTokens >= effectiveDraft.contextLength && <InlineNotice tone="warning">Lower maximum output tokens below {effectiveDraft.contextLength.toLocaleString()} to fit the loaded context.</InlineNotice>}
        <label className="local-image-option"><input type="checkbox" checked={effectiveDraft.images} disabled={busy} onChange={event => { imageOverrides.current.add(localModelSettingsKey(draft)); setDraft({ ...draft, images: event.target.checked }); }} />This model accepts images</label>
      </Disclosure>
      <div className="local-model-actions"><button className="text-button" type="submit" disabled={busy || !draft.model.trim()}><Icon name="model" />Use local model</button><span className="setting-detail">Runs on the Ada server PC</span></div>
    </form>
  </section>;
}
