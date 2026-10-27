import { useEffect, useRef, useState } from 'react';
import type { ReleaseReference, RuntimeRecoveryState } from '../../../../packages/protocol/src/self-change.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { Dialog } from './design-system/dialog.tsx';
import { SelectField } from './design-system/select.tsx';
import './recovery-runtime.css';

export function RuntimeRecovery({ engine = false }: { engine?: boolean }) {
  const [state, setState] = useState<RuntimeRecoveryState>(), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [choosing, setChoosing] = useState(false), [choice, setChoice] = useState('');
  const pending = useRef<{ id: string; expected: ReleaseReference | null; target: ReleaseReference | null }>(undefined);
  const versions = state?.versions ?? [];
  const selectedVersion = versions.find(version => (version.reference?.id ?? 'installed') === choice);
  const latest = state?.changes.at(-1), waiting = latest?.status === 'pending';
  const setupActivated = !engine && !state?.selection?.current && Boolean(state?.selection?.previous) &&
    (state?.selection?.recoveryReason === 'A newer installed Ada package is active.' ||
      state?.selection?.recoveryReason === 'Setup activated the installed version. The previous self-updated version is available to restore.');
  useEffect(() => {
    let current = true;
    const read = async () => {
      try {
        const all = await window.ada.runtimeState(), next = engine ? all.engines ?? { selection: null, changes: [] } : all; if (!current) return;
        setState(next); setError(previous => previous === 'Could not check the installed version.' ? undefined : previous);
        if (pending.current && next.changes.some(change => change.id === pending.current!.id && change.status !== 'pending')) pending.current = undefined;
      } catch { if (current) setError('Could not check the installed version.'); }
    };
    void read();
    const timer = waiting || pending.current ? setInterval(() => void read(), 1500) : undefined;
    return () => { current = false; if (timer) clearInterval(timer); };
  }, [refresh, waiting, engine]);
  async function restore() {
    if (busy || waiting || !state?.selection || !selectedVersion?.available) return;
    pending.current ??= { id: crypto.randomUUID(), expected: state.selection.current, target: selectedVersion.reference };
    setBusy(true); setError(undefined);
    try { await window.ada.restoreRuntime(pending.current.id, pending.current.expected, engine, pending.current.target); setChoosing(false); }
    catch (error) {
      const message = error instanceof Error ? error.message : '', prefix = 'Restore request rejected: ', index = message.indexOf(prefix);
      if (index >= 0) { pending.current = undefined; setError(message.slice(index + prefix.length)); }
      else setError('Could not confirm restoration. Check the version before retrying.');
    }
    finally { setBusy(false); setRefresh(value => value + 1); }
  }
  if (!state?.selection && !state?.changes.length && !state?.desktop?.error && !error && (engine || !state?.build)) return null;
  return <section className="runtime-recovery" aria-label={engine ? 'App version' : 'Server version'}>
    <div className="runtime-heading">
      <div className="runtime-version">
        <h3>{engine ? 'App version' : 'Server version'}</h3>
        <span>{waiting ? 'Switching versions…' : state?.selection?.current ? 'Self-updated' : 'Installed'}{!engine && state?.build && <> <strong>v{state.build.version}</strong></>}</span>
      </div>
      {state?.selection && <button className="recovery-create" disabled={busy || waiting} onClick={() => { const initial = versions.find(version => version.available && version.previous) ?? versions.find(version => version.available); setChoice(pending.current?.target?.id ?? (pending.current ? 'installed' : initial?.reference?.id ?? 'installed')); setChoosing(true); }}><Icon name={busy || waiting ? 'refresh' : 'history'} className={busy || waiting ? 'recovery-working' : ''} />{busy || waiting ? 'Working…' : 'Restore previous version'}</button>}
    </div>
    {state?.selection && <p className="runtime-context">{setupActivated ? 'Restore the earlier self-updated build. Your notes and tasks stay.' : 'Restoring keeps your notes and tasks.'}</p>}
      {latest?.status === 'adopted' && latest.mode === 'restore' && <p className="recovery-notice" role="status"><Icon name="check" />Previous version restored.</p>}
      {state?.selection?.recoveryReason && !setupActivated && <InlineNotice>{state.selection.recoveryReason}</InlineNotice>}
      {state?.desktop?.error && <InlineNotice tone="danger">{state.desktop.error}</InlineNotice>}
      {(error || latest?.error) && <InlineNotice tone="danger">{error ?? latest?.error}<button onClick={() => setRefresh(value => value + 1)}>Refresh</button></InlineNotice>}
    {choosing && <Dialog title={engine ? 'Restore app version' : 'Restore server version'} closeDisabled={busy} onClose={() => setChoosing(false)}>
      <div className="runtime-restore-dialog">
        <p>Choose a version previously used on this PC. Ada will check its files before switching.</p>
        {state?.build && <p className="runtime-context">Running v{state.build.version}</p>}
        {versions.some(version => version.available) ? <SelectField label="Version to restore" value={choice} disabled={busy || Boolean(pending.current)} options={versions.filter(version => version.available).map(version => ({ value: version.reference?.id ?? 'installed', label: `v${version.version}${version.previous ? ', previous' : ''}${version.reference ? version.createdAt ? `, ${new Date(version.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : '' : ', installed package'}` }))} onChange={setChoice} /> : <InlineNotice>No compatible saved version is available on this PC.</InlineNotice>}
        {versions.filter(version => !version.available).map(version => <p className="runtime-context" key={version.reference?.id ?? 'installed'}>{version.version}: {version.reason}</p>)}
        <p>{engine ? 'Ada will restart the app and server.' : 'Ada will restart the server.'} Your notes, tasks and files stay.</p>
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        <div className="runtime-restore-actions"><TextButton autoFocus disabled={busy} onClick={() => setChoosing(false)}>Cancel</TextButton><TextButton icon="history" disabled={busy || !selectedVersion?.available} onClick={() => void restore()}>{busy ? 'Requesting restore…' : selectedVersion ? `Restore v${selectedVersion.version}` : 'Restore version'}</TextButton></div>
      </div>
    </Dialog>}
  </section>;
}
