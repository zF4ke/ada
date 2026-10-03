import { useState } from 'react';
import { zenChoice, cliChoice, isCodexModel, type ModelState } from '../../../../packages/protocol/src/models.ts';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { BrandIcon } from './design-system/brand-icon.tsx';
import { Disclosure } from './design-system/disclosure.tsx';

type Props = {
  state: ModelState; busy: boolean; testing: boolean;
  setState(state: ModelState): void;
  action(work: () => Promise<void>): Promise<void>;
  test(): void;
};

export function ModelConnection({ state, busy, testing, setState, action, test }: Props) {
  const selected = state.configuration.selected;
  const isZen = selected === zenChoice.id, isCli = selected === cliChoice.id, isCodex = isCodexModel(selected);
  const connector = isCodex ? 'Codex' : isZen || isCli ? 'Zen' : 'OpenRouter';
  const provider = isCodex ? 'codex' : isZen || isCli ? 'zen' : 'openrouter';
  const accountConfigured = state.connections?.[provider] ?? state.configured;
  const [keys, setKeys] = useState<Record<string, string>>({});
  const key = keys[provider] ?? '';
  const setKey = (value: string) => setKeys(previous => ({ ...previous, [provider]: value }));
  const [acceptedPolicy, setAcceptedPolicy] = useState('');
  const [pendingPolicy, setPendingPolicy] = useState<boolean>();
  const accepted = Boolean(state.zenPolicy && (acceptedPolicy === state.zenPolicy.revision || state.configuration.zenPolicy === state.zenPolicy.revision));
  return (
      <Disclosure key={connector} className="model-details section-card model-connection" title={<span className="section-card-title"><BrandIcon brand={isCodex ? 'openai' : isZen || isCli ? 'opencode' : 'openrouter'} compact />{connector} connection<small>{accountConfigured ? 'Connected' : 'Connect your account'}</small></span>} defaultOpen={!accountConfigured}>
      {isCodex && <div className="model-test"><span>{state?.codex?.error ?? (accountConfigured ? `Connected${state?.codex?.usedPercent == null ? '' : `, ${state.codex.usedPercent}% of current allowance used`}` : 'Sign in through the Codex app or CLI.')}</span><button className="text-button" disabled={busy} onClick={() => void action(async () => setState(await window.ada.models(true)))}><Icon name="refresh" />Check connection</button></div>}
      {isZen && state?.configuration.zenCharge && <InlineNotice tone="danger"><span>Zen reported a ${state.configuration.zenCharge.cost} charge. Requests are paused.</span><button className="text-button" disabled={busy} onClick={() => void action(async () => setState(await window.ada.reviewZenCharge()))}>Resume after billing review</button></InlineNotice>}
      {isCli && <InlineNotice tone="warning">Experimental CLI route. Requires a qualified OpenCode version.</InlineNotice>}
      {!isCodex && <form className="model-account" onSubmit={event => { event.preventDefault(); void action(async () => { setState(isZen || isCli ? await window.ada.connectZen(key, state!.zenPolicy!.revision) : await window.ada.connectOpenRouter(key)); setKey(''); }); }}>
        <label className="sr-only" htmlFor="provider-key">{connector} API key</label>
        {(isZen || isCli) && <label className="data-use"><input type="checkbox" checked={pendingPolicy ?? accepted} disabled={busy || !state?.zenPolicy} onChange={event => {
          const revision = event.target.checked ? state!.zenPolicy!.revision : '';
          if (accountConfigured) { setPendingPolicy(Boolean(revision)); void action(async () => { try { setState(await window.ada.configureModels({ ...state!.configuration, zenPolicy: revision || undefined })); setAcceptedPolicy(''); } finally { setPendingPolicy(undefined); } }); }
          else setAcceptedPolicy(revision);
        }} /><span>Allow Meta to train on prompts and replies</span></label>}
        <div><input id="provider-key" type="password" disabled={busy} autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder="API key" /><button className="text-button" type="submit" disabled={busy || !key || (isZen || isCli) && !accepted}><Icon name="key" />{accountConfigured ? 'Update key' : 'Connect'}</button></div>
      </form>}
      {(isZen || isCli) && <Disclosure className="connection-policy" title="Data use and availability">{state?.zenPolicy ? <><p>Published free for a limited time. Remaining quota and the end date are not supplied.</p><p>Pricing is checked before each request. Zen does not document a zero-spend cap for this route.</p><p className="policy-original">{state.zenPolicy.text}</p></> : <p>Refresh to check the current offer and data use.</p>}</Disclosure>}
      {accountConfigured && <div className="model-test"><button className="text-button" disabled={busy || testing || (isZen || isCli) && !accepted} onClick={test}><Icon name="play" />Test selected model</button></div>}
      </Disclosure>
  );
}
