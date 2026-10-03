import { useId, useRef, useState } from 'react';
import { localChoice, type LocalModelConfiguration, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { localGenerationProfiles } from '../../../../packages/protocol/src/local-generation.ts';
import { localModelDefaults, localModelLimits, localModelSettingsFor, saveLocalModelSettings } from '../../../../packages/protocol/src/local-model-settings.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';

export function LocalModelSettings({ state, busy, save, refresh }: { state: ModelState; busy: boolean;
  save(configuration: ModelState['configuration']): void; refresh(baseUrl: string): Promise<{ models: string[] }> }) {
  const [draft, setDraft] = useState<LocalModelConfiguration>(state.configuration.local ?? localModelDefaults());
  const draftProfiles = useRef(state.configuration.localModels ?? []);
  const generationGroup = useId();
  function changeConnection(baseUrl: string, model: string) {
    draftProfiles.current = saveLocalModelSettings(draftProfiles.current, draft);
    setDraft(localModelSettingsFor(baseUrl, model, draftProfiles.current));
  }
  const normalizedUrl = (value: string) => value.trim().replace(/\/$/, '');
  const [discovery, setDiscovery] = useState({ baseUrl: normalizedUrl(draft.baseUrl), models: state.local?.models ?? [], error: state.local?.error ?? '', checked: false });
  const [searching, setSearching] = useState(false);
  const currentDiscovery = discovery.baseUrl === normalizedUrl(draft.baseUrl) ? discovery : undefined;
  async function findModels() {
    const baseUrl = normalizedUrl(draft.baseUrl);
    setSearching(true);
    setDiscovery({ baseUrl, models: [], error: '', checked: false });
    try { const result = await refresh(baseUrl); setDiscovery({ baseUrl, models: result.models, error: '', checked: true }); }
    catch (failure) { setDiscovery({ baseUrl, models: [], error: failure instanceof Error ? failure.message.split('Error: ').at(-1)! : 'Could not find models on this server.', checked: false }); }
    finally { setSearching(false); }
  }
  return <section className="local-model-settings" aria-label="Local model connection">
    <div className="model-section-heading"><span>Local server</span><button className="text-button" disabled={busy || searching || !draft.baseUrl.trim()} aria-busy={searching} onClick={() => void findModels()}><Icon name="refresh" />{searching ? 'Finding models...' : 'Find models'}</button></div>
    <form className="local-model-form" onSubmit={event => { event.preventDefault(); save({ ...state.configuration, local: draft,
      localModels: saveLocalModelSettings(state.configuration.localModels ?? [], draft), selected: localChoice.id,
      routes: [...state.configuration.routes.filter(route => route.model !== localChoice.id), { model: localChoice.id, providers: ['local'], charging: 'local' }] }); }}>
      <label>Server URL<input value={draft.baseUrl} disabled={busy} onChange={event => changeConnection(event.target.value, draft.model)} spellCheck={false} /></label>
      <label>Model ID<input value={draft.model} disabled={busy} onChange={event => changeConnection(draft.baseUrl, event.target.value)} spellCheck={false} autoComplete="off" /></label>
      {currentDiscovery?.models.length ? <div className="local-model-suggestions">{currentDiscovery.models.map(model => <button key={model} type="button" className="text-button" disabled={busy} onClick={() => changeConnection(draft.baseUrl, model)}>{model}</button>)}</div> : currentDiscovery?.error ? <InlineNotice tone="danger">{currentDiscovery.error}</InlineNotice> : currentDiscovery?.checked && <p className="setting-detail">This server reported no models.</p>}
      <fieldset className="local-generation" disabled={busy}><legend>Generation</legend><div className="local-generation-options">
        {localGenerationProfiles.map(({ id: profile, label }) => <label key={profile}>
          <input type="radio" name={generationGroup} value={profile} checked={(draft.generationProfile ?? 'server') === profile}
            onChange={() => setDraft({ ...draft, generationProfile: profile })} />{label}
        </label>)}
      </div></fieldset>
      <Disclosure title="Context and images">
        <div className="local-token-limits"><label>Loaded context tokens<input type="number" min={localModelLimits.minContext} max={localModelLimits.maxContext} value={draft.contextLength} disabled={busy} onChange={event => setDraft({ ...draft, contextLength: Number(event.target.value) })} /></label>
          <label>Maximum output tokens<input type="number" min={localModelLimits.minOutput} max={draft.contextLength - 1} value={draft.maxOutputTokens} disabled={busy} onChange={event => setDraft({ ...draft, maxOutputTokens: Number(event.target.value) })} /></label></div>
        <p className="setting-detail">Match the context loaded in your runtime. More context uses more GPU memory.</p>
        <label className="local-image-option"><input type="checkbox" checked={draft.images} disabled={busy} onChange={event => setDraft({ ...draft, images: event.target.checked })} />This model accepts images</label>
      </Disclosure>
      <div className="local-model-actions"><button className="text-button" type="submit" disabled={busy || !draft.model.trim()}><Icon name="model" />Use local model</button><span className="setting-detail">Runs on the Ada server PC</span></div>
    </form>
  </section>;
}
