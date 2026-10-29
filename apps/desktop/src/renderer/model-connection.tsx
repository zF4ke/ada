import { useState } from 'react';
import type { ModelState } from '../../../../packages/protocol/src/models.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { BrandIcon } from './design-system/brand-icon.tsx';
import { ProviderKeyForm } from './provider-key-form.tsx';
import { WebSearchSettings } from './web-search-settings.tsx';
import { IntelligenceSettings } from './intelligence-settings.tsx';
import { MediaSettings } from './media-settings.tsx';
import { Dialog } from './design-system/dialog.tsx';
import { ConnectionStatus } from './connection-status.tsx';
import type { ModelConfigurationMutation } from './model-configuration-mutations.ts';

export function ModelConnections({ state, busy, setState, action, save }: { state: ModelState; busy: boolean; setState(state: ModelState): void; action(work: () => Promise<void>): Promise<void>; save(change: ModelConfigurationMutation): Promise<void> }) {
  const [acceptedPolicy, setAcceptedPolicy] = useState('');
  const [savingPolicy, setSavingPolicy] = useState(false), [policyError, setPolicyError] = useState('');
  const [details, setDetails] = useState<'data-use' | 'environment'>();
  const [pendingChoice, setPendingChoice] = useState<boolean>();
  const accepted = pendingChoice ?? Boolean(state.zenPolicy && (acceptedPolicy === state.zenPolicy.revision || state.configuration.zenPolicy === state.zenPolicy.revision));
  const connections = state.connections;
  return <section className="provider-connections" aria-label="Connections">
    <div className="model-section-heading"><h3>AI providers</h3><span className="model-section-actions"><TextButton icon="spark" onClick={() => void window.ada.setOnboarded(false)}>Setup guide</TextButton><TextButton icon="terminal" onClick={() => setDetails('environment')}>Environment setup</TextButton></span></div>
    <section className="provider-connection" aria-label="OpenRouter connection">
      <div className="provider-heading"><BrandIcon brand="openrouter" compact /><h4>OpenRouter</h4><ConnectionStatus connected={connections?.openrouter ?? state.configured} /></div>
      <ProviderKeyForm provider="OpenRouter" configured={connections?.openrouter ?? state.configured} busy={busy} action={action} save={async key => setState(await window.ada.connectOpenRouter(key))} />
    </section>
    <section className="provider-connection" aria-label="OpenCode connection">
      <div className="provider-heading"><BrandIcon brand="opencode" compact /><h4>OpenCode</h4><ConnectionStatus connected={Boolean(connections?.zen)} /></div>
      <ProviderKeyForm provider="Zen" configured={Boolean(connections?.zen)} busy={busy} action={action} save={async key => setState(await window.ada.connectZen(key, accepted && state.zenPolicy ? state.zenPolicy.revision : undefined))}>
        <label className="data-use"><input type="checkbox" role="switch" className="ui-switch" checked={accepted} disabled={busy || savingPolicy || !state.zenPolicy} aria-busy={savingPolicy} onChange={event => {
          const revision = event.target.checked ? state.zenPolicy!.revision : '';
          if (connections?.zen) {
            // The switch follows the owner's choice at once; a failed save puts it back.
            setSavingPolicy(true); setPolicyError(''); setPendingChoice(Boolean(revision));
            void save(configuration => ({ ...configuration, zenPolicy: revision || undefined })).then(() => setAcceptedPolicy(''))
              .catch(() => setPolicyError('Could not save data use consent. Try again.')).finally(() => { setPendingChoice(undefined); setSavingPolicy(false); });
          }
          else setAcceptedPolicy(revision);
        }} />Allow Meta to train on prompts and replies</label>
        {policyError && <InlineNotice tone="danger">{policyError}</InlineNotice>}
        <TextButton onClick={() => setDetails('data-use')}>Data use details</TextButton>
      </ProviderKeyForm>
      {state.configuration.zenCharge && <InlineNotice tone="danger">Zen reported a ${state.configuration.zenCharge.cost} charge. Requests are paused.<button className="text-button" disabled={busy} onClick={() => void action(async () => setState(await window.ada.reviewZenCharge()))}>Resume after billing review</button></InlineNotice>}
    </section>
    <section className="provider-connection" aria-label="Codex connection">
      <div className="provider-heading"><BrandIcon brand="openai" compact /><h4>Codex</h4><ConnectionStatus connected={Boolean(connections?.codex)} /></div>
      <p className="setting-detail">Sign in through Codex on the Ada server PC.</p>
      {state.codex?.error && <InlineNotice tone="warning">{state.codex.error}</InlineNotice>}
      {state.codex?.usedPercent != null && <p className="setting-detail">{state.codex.usedPercent}% of current allowance used</p>}
      <button className="text-button" disabled={busy} onClick={() => void action(async () => setState(await window.ada.models(true)))}><Icon name="refresh" />Check connection</button>
    </section>
    <WebSearchSettings inline />
    <IntelligenceSettings />
    <MediaSettings connection={window.ada.mediaConnection} />
    {details && <Dialog title={details === 'data-use' ? 'Data use' : 'Environment setup'} onClose={() => setDetails(undefined)}>
      {details === 'data-use' ? <p className="setting-detail connection-policy-text">{state.zenPolicy?.text ?? 'Refresh model information to check current data use before connecting.'}</p> : <div className="connection-setup">
      <p className="setting-detail">Set these variables on the Ada server PC, then restart its server. Saved keys take precedence.</p>
      <dl><div><dt>OpenRouter</dt><dd><code>OPENROUTER_API_KEY</code></dd></div><div><dt>OpenCode Zen</dt><dd><code>OPENCODE_API_KEY</code></dd></div><div><dt>Web search</dt><dd><code>SERPER_API_KEY</code></dd></div><div><dt>Images and voice</dt><dd><code>ADA_MEDIA_API_KEY</code></dd></div></dl>
      <p className="setting-detail">OpenCode uses Ada's qualified CLI. Codex uses its app or CLI sign-in and needs no API key. Web search uses your Serper credits.</p>
    </div>}</Dialog>}
  </section>;
}
