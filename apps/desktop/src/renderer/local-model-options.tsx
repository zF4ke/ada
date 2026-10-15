import { useId } from 'react';
import type { LocalModelConfiguration } from '../../../../packages/protocol/src/models.ts';
import { localGenerationProfiles } from '../../../../packages/protocol/src/local-generation.ts';
import { localModelLimits } from '../../../../packages/protocol/src/local-model-settings.ts';
import { InlineNotice } from './design-system/components.tsx';

export function LocalModelOptions({ configuration, loadedContext, busy, change }: { configuration: LocalModelConfiguration; loadedContext: boolean; busy: boolean; change(update: Partial<LocalModelConfiguration>): void }) {
  const samplingGroup = useId();
  return <>
    <fieldset className="local-generation" disabled={busy}><legend>Response settings</legend><div className="local-generation-options">
      {localGenerationProfiles.map(({ id: profile }) => <label key={profile}>
        <input type="radio" name={samplingGroup} value={profile} checked={(configuration.generationProfile ?? 'server') === profile}
          onChange={() => change({ generationProfile: profile })} />{profile === 'server' ? 'Runtime defaults' : 'Qwen 3.5 recommended'}
      </label>)}
    </div><p className="setting-detail">{configuration.generationProfile === 'qwen35' ? "Ada applies Qwen's recommended settings for answer variation and repetition." : 'Uses the response settings in LM Studio or your local runtime.'}</p></fieldset>
    <div className="local-context-settings">
      <div className="local-token-limits"><label>Loaded context tokens<input type="number" min={localModelLimits.minContext} max={localModelLimits.maxContext} value={configuration.contextLength} readOnly={loadedContext} disabled={busy} onChange={event => change({ contextLength: Number(event.target.value) })} /></label>
        <label>Maximum output tokens<input type="number" min={localModelLimits.minOutput} max={configuration.contextLength - 1} value={configuration.maxOutputTokens} disabled={busy} onChange={event => change({ maxOutputTokens: Number(event.target.value) })} /></label></div>
      <p className="setting-detail">{loadedContext ? 'Read from the loaded runtime. Reload the model there to change context.' : 'Match the context loaded in your runtime. More context uses more GPU memory.'}</p>
      {configuration.maxOutputTokens >= configuration.contextLength && <InlineNotice tone="warning">Lower maximum output tokens below {configuration.contextLength.toLocaleString()} to fit the loaded context.</InlineNotice>}
      <label className="local-image-option"><input type="checkbox" role="switch" className="ui-switch" checked={configuration.images} disabled={busy} onChange={event => change({ images: event.target.checked })} />This model accepts images</label>
    </div>
  </>;
}
