import { useEffect, useRef, useState } from 'react';
import type { PersonalSourceMode, PersonalSourceState } from '../../../../packages/protocol/src/personal-source.ts';
import { Dialog } from './design-system/dialog.tsx';
import { TextInput, Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import './personal-source.css';
import { ModelBrandIcon } from './design-system/brand-icon.tsx';
import { allModelChoices } from '../../../../packages/protocol/src/models.ts';

export function PersonalSourceSettings({ model }: { model: string }) {
  const [open, setOpen] = useState(false), [state, setState] = useState<PersonalSourceState>(), [mode, setMode] = useState<PersonalSourceMode>('local');
  const [repository, setRepository] = useState(''), [checkout, setCheckout] = useState(''), [name, setName] = useState('ada');
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [notice, setNotice] = useState('');
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => { if (error || notice) feedback.current?.scrollIntoView({ block: 'nearest' }); }, [error, notice]);
  const apply = (next: PersonalSourceState) => { setState(next); setMode(next.configuration.mode); setRepository(next.configuration.repository ?? ''); setCheckout(next.configuration.checkout ?? ''); };
  async function show() {
    setOpen(true); setBusy(true); setError(''); setNotice('');
    try { apply(await window.ada.personalSource()); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Personal source is unavailable.'); }
    finally { setBusy(false); }
  }
  async function action(work: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Source settings could not be updated.'); }
    finally { setBusy(false); }
  }
  const save = async () => apply(await window.ada.personalSource({ action: 'configure', mode, repository: mode === 'local' ? null : repository, ...(checkout.trim() ? { checkout: checkout.trim() } : {}) }));
  return <section className="personal-source-settings"><h3>Personal source</h3>
    <p className="setting-detail">Keep Ada's changes in a local Git repository or your own fork. You manage the client and server as one personal release.</p>
    <TextButton icon="terminal" onClick={() => void show()}>Manage source and updates</TextButton>
    {open && <Dialog title="Your Ada source" closeDisabled={busy} onClose={() => setOpen(false)}>
      <div className="personal-source-form">
        <fieldset disabled={busy || !state}><legend>Choose how to keep your changes</legend>
          {([['local', 'terminal', 'Local Git', 'Keep source on this PC. No GitHub account needed.'], ['manual', 'connections', 'Fork URL', 'Create or manage a repository yourself, then link its URL.'], ['github-cli', 'group', 'GitHub CLI', 'Use the account signed into gh on this PC.']] as const).map(([value, icon, label, detail]) =>
            <label className="personal-source-mode" key={value}><input type="radio" name="personal-source-mode" checked={mode === value} onChange={() => setMode(value)} /><Icon name={icon} /><span><strong>{label}</strong><small>{detail}</small></span></label>)}
        </fieldset>
        {mode !== 'local' && <div className="personal-source-repository">
          <label>Repository URL<TextInput type="url" autoComplete="off" placeholder="https://github.com/you/ada" value={repository} onChange={event => setRepository(event.target.value)} disabled={busy || !state} /></label>
          <TextButton icon="plus" disabled={busy} onClick={() => void window.ada.openExternalLink('https://github.com/zF4ke/ada/fork')}>Create fork on GitHub</TextButton>
          <p className="setting-detail">A fork follows its upstream access rules. Use a separate private repository if you need an independent access policy. Linking saves the URL without uploading code.</p>
        </div>}
        {mode === 'github-cli' && <div className="personal-source-create">
          <label>New fork name<TextInput value={name} onChange={event => setName(event.target.value)} disabled={busy || !state?.githubCli} maxLength={100} /></label>
          <TextButton icon="plus" disabled={busy || !state?.githubCli || !name.trim()} onClick={() => void action(async () => { apply(await window.ada.personalSource({ action: 'create-fork', name: name.trim() })); setNotice('Fork created and linked. No local code was uploaded.'); })}>Create fork with GitHub CLI</TextButton>
          {!state?.githubCli && <p className="setting-detail">Install GitHub CLI and run gh auth login, or choose Fork URL.</p>}
        </div>}
        <label>Existing local Ada checkout, optional<TextInput value={checkout} onChange={event => setCheckout(event.target.value)} placeholder="Use Ada's managed source" disabled={busy || !state} /></label>
        {state?.sourcePath && <p className="setting-detail personal-source-path">Current checkout: {state.sourcePath}</p>}
        {state?.runningCommit && <p className="setting-detail personal-source-path">Running commit: {state.runningCommit}</p>}
        <p className="setting-detail">Prepare a merge with your configured model, inspect its tests and conflicts, then review before activation or publication. Provider costs can apply. These controls manage this PC's source.</p>
        <p className="personal-source-model"><ModelBrandIcon model={model} compact /><span>{allModelChoices.find(choice => choice.id === model)?.name ?? model}</span></p>
        <div ref={feedback}>{notice && <p className="setting-detail" role="status">{notice}</p>}
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}</div>
      </div>
      <footer className="personal-source-actions"><TextButton disabled={busy} onClick={() => setOpen(false)}>Close</TextButton><TextButton icon="edit" disabled={busy || !state || mode !== 'local' && !repository.trim()} onClick={() => void action(async () => { await save(); await window.ada.prepareSourceUpdate(); setNotice('Update request received by Ada. Follow the task in Conversation. The running version stays active.'); })}>Prepare update with Ada</TextButton><TextButton className="dialog-primary" disabled={busy || !state || mode !== 'local' && !repository.trim()} onClick={() => void action(async () => { await save(); setOpen(false); })}>{busy ? 'Working…' : 'Save'}</TextButton></footer>
    </Dialog>}
  </section>;
}
