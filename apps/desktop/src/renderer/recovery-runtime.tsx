import { useEffect, useRef, useState } from 'react';
import type { ReleaseReference, RuntimeRecoveryState } from '../../../../packages/protocol/src/self-change.ts';
import { Disclosure } from './design-system/disclosure.tsx';
import { Icon, InlineNotice } from './design-system/components.tsx';

export function RuntimeRecovery() {
  const [state, setState] = useState<RuntimeRecoveryState>(), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const pending = useRef<{ id: string; expected: ReleaseReference | null }>(undefined);
  const latest = state?.changes.at(-1), waiting = latest?.status === 'pending';
  useEffect(() => {
    let current = true;
    const read = async () => {
      try {
        const next = await window.ada.runtimeState(); if (!current) return;
        setState(next); setError(undefined);
        if (pending.current && next.changes.some(change => change.id === pending.current!.id && change.status !== 'pending')) pending.current = undefined;
      } catch { if (current) setError('Could not check the server version.'); }
    };
    void read();
    const timer = waiting || pending.current ? setInterval(() => void read(), 1500) : undefined;
    return () => { current = false; if (timer) clearInterval(timer); };
  }, [refresh, waiting]);
  async function restore() {
    if (busy || waiting || !state?.selection) return;
    pending.current ??= { id: crypto.randomUUID(), expected: state.selection.current };
    setBusy(true); setError(undefined);
    try { await window.ada.restoreRuntime(pending.current.id, pending.current.expected); }
    catch { setError('Could not confirm restoration. Check the version before retrying.'); }
    finally { setBusy(false); setRefresh(value => value + 1); }
  }
  if (!state?.selection && !state?.changes.length && !state?.desktop?.error && !error) return null;
  return <section className="runtime-recovery"><Disclosure title="Server version">
    <div className="runtime-recovery-body">
      <p>{waiting ? 'Switching versions…' : state?.selection?.current ? 'Provisional update' : 'Installed version'}</p>
      {state?.selection && <><p className="recovery-description">Restoration keeps your current notes and tasks.</p>
        <button className="recovery-create" disabled={busy || waiting} onClick={() => void restore()}><Icon name={busy || waiting ? 'refresh' : 'history'} className={busy || waiting ? 'recovery-working' : ''} />{busy || waiting ? 'Working…' : 'Restore previous version'}</button></>}
      {latest?.status === 'adopted' && latest.mode === 'restore' && <p className="recovery-notice" role="status"><Icon name="check" />Previous version restored.</p>}
      {state?.selection?.recoveryReason && <InlineNotice>{state.selection.recoveryReason}</InlineNotice>}
      {state?.desktop?.error && <InlineNotice tone="danger">{state.desktop.error}</InlineNotice>}
      {(error || latest?.error) && <InlineNotice tone="danger">{error ?? latest?.error}<button onClick={() => setRefresh(value => value + 1)}>Refresh</button></InlineNotice>}
    </div>
  </Disclosure></section>;
}
