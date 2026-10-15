import { useState } from 'react';
import type { ModelState } from '../../../../packages/protocol/src/models.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { BrandIcon } from './design-system/brand-icon.tsx';
import { ProviderKeyForm } from './provider-key-form.tsx';
import { WebSearchSettings } from './web-search-settings.tsx';
import { GoogleCalendarSettings } from './google-calendar-settings.tsx';
import { RecentThreadSettings } from './recent-thread-settings.tsx';
import { Disclosure } from './design-system/disclosure.tsx';

export function ModelConnections({ state, busy, setState, action }: { state: ModelState; busy: boolean; setState(state: ModelState): void; action(work: () => Promise<void>): Promise<void> }) {
  const [acceptedPolicy, setAcceptedPolicy] = useState('');
  const accepted = Boolean(state.zenPolicy && (acceptedPolicy === state.zenPolicy.revision || state.configuration.zenPolicy === state.zenPolicy.revision));
  const connections = state.connections;
  return <section className="provider-connections" aria-label="Connections">
    <h3>Connections</h3>
    <section className="provider-connection" aria-label="OpenRouter connection">
      <div className="provider-heading"><BrandIcon brand="openrouter" compact /><h4>OpenRouter</h4><span>{(connections?.openrouter ?? state.configured) ? 'Connected' : 'Not connected'}</span></div>
      <ProviderKeyForm provider="OpenRouter" configured={connections?.openrouter ?? state.configured} busy={busy} action={action} save={async key => setState(await window.ada.connectOpenRouter(key))} />
    </section>
    <section className="provider-connection" aria-label="OpenCode connection">
      <div className="provider-heading"><BrandIcon brand="opencode" compact /><h4>OpenCode</h4><span>{connections?.zen ? 'Connected' : 'Not connected'}</span></div>
      <ProviderKeyForm provider="Zen" configured={Boolean(connections?.zen)} busy={busy} allowed={accepted} action={action} save={async key => setState(await window.ada.connectZen(key, state.zenPolicy!.revision))}>
        <label className="data-use"><input type="checkbox" checked={accepted} disabled={busy || !state.zenPolicy} onChange={event => {
          const revision = event.target.checked ? state.zenPolicy!.revision : '';
          if (connections?.zen) void action(async () => { setState(await window.ada.configureModels({ ...state.configuration, zenPolicy: revision || undefined })); setAcceptedPolicy(''); });
          else setAcceptedPolicy(revision);
        }} />Allow Meta to train on prompts and replies</label>
        <Disclosure title="Data use details"><p className="setting-detail connection-policy-text">{state.zenPolicy?.text ?? 'Refresh model information to check current data use before connecting.'}</p></Disclosure>
      </ProviderKeyForm>
      {state.configuration.zenCharge && <InlineNotice tone="danger">Zen reported a ${state.configuration.zenCharge.cost} charge. Requests are paused.<button className="text-button" disabled={busy} onClick={() => void action(async () => setState(await window.ada.reviewZenCharge()))}>Resume after billing review</button></InlineNotice>}
    </section>
    <section className="provider-connection" aria-label="Codex connection">
      <div className="provider-heading"><BrandIcon brand="openai" compact /><h4>Codex</h4><span>{connections?.codex ? 'Connected' : 'Not connected'}</span></div>
      <p className="setting-detail">Sign in through Codex on the Ada server PC.</p>
      {state.codex?.error && <InlineNotice tone="warning">{state.codex.error}</InlineNotice>}
      {state.codex?.usedPercent != null && <p className="setting-detail">{state.codex.usedPercent}% of current allowance used</p>}
      <button className="text-button" disabled={busy} onClick={() => void action(async () => setState(await window.ada.models(true)))}><Icon name="refresh" />Check connection</button>
    </section>
    <WebSearchSettings inline />
    <GoogleCalendarSettings />
    <RecentThreadSettings />
    <Disclosure className="connection-setup" title="Environment setup">
      <p className="setting-detail">Set these variables on the Ada server PC, then restart its server. Saved keys take precedence.</p>
      <dl><div><dt>OpenRouter</dt><dd><code>OPENROUTER_API_KEY</code></dd></div><div><dt>OpenCode Zen</dt><dd><code>OPENCODE_API_KEY</code></dd></div><div><dt>Web search</dt><dd><code>SERPER_API_KEY</code></dd></div></dl>
      <p className="setting-detail">OpenCode uses Ada's qualified CLI. Codex uses its app or CLI sign-in and needs no API key. Web search uses your Serper credits.</p>
    </Disclosure>
  </section>;
}
