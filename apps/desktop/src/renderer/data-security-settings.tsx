import { useEffect, useState } from 'react';
import type { DataSecurityState } from '../../../../packages/protocol/src/data-security.ts';
import { Dialog } from './design-system/dialog.tsx';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import './data-security-settings.css';

const status: Record<DataSecurityState['phase'], string> = { legacy: 'Not encrypted', pending: 'Ready to encrypt', migrating: 'Encryption needs to finish', encrypted: 'Encrypted', 'needs-recovery': 'Unlock needed' };
export function DataSecuritySettings() {
  const [state, setState] = useState<DataSecurityState>(), [open, setOpen] = useState(false), [password, setPassword] = useState(''), [confirm, setConfirm] = useState(''), [current, setCurrent] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  useEffect(() => { let alive = true; void window.ada.dataSecurity().then(value => { if (alive) setState(value); }).catch(() => { if (alive) setError('Data protection is unavailable.'); }); return () => { alive = false; }; }, []);
  const recovery = state?.phase === 'needs-recovery';
  const changing = state?.phase === 'encrypted';
  function close() { setOpen(false); setPassword(''); setConfirm(''); setCurrent(''); setError(''); }
  async function save() {
    if (!recovery && password !== confirm) { setError('The master passwords do not match.'); return; }
    setBusy(true); setError('');
    try {
      const value = await window.ada.dataSecurity({ action: recovery ? 'recover' : changing ? 'change-password' : 'enable', password, ...(state?.recoveryAvailable && !recovery ? { currentPassword: current } : {}) });
      setState(value); setPassword(''); setConfirm(''); setCurrent(''); setOpen(false);
      setMessage(changing ? 'Master password changed.' : recovery ? 'Restarting Ada…' : 'Restarting Ada to encrypt this PC…');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Data protection could not be updated.'); setState(await window.ada.dataSecurity().catch(() => state)); }
    finally { setBusy(false); }
  }
  return <section className="data-security-settings" aria-label="Data protection">
    <div className="data-security-heading"><h3 className="settings-section-title"><Icon name="checkpoint" />Data protection</h3><span role="status">{state ? status[state.phase] : error ? 'Unavailable' : 'Loading'}</span></div>
    <p className="setting-detail">{changing ? 'Memory, attachments, drafts and local recovery copies are encrypted on this PC. Windows unlocks them automatically. Paired PCs keep their own keys.' : recovery ? 'Use your master password to restore access on this Windows account. Your saved data stays in place.' : 'Encrypt memory, attachments, drafts and local recovery copies. Set a master password once, then use Ada and paired PCs without a daily password prompt.'}</p>
    <TextButton disabled={busy || !state || state.phase === 'migrating'} onClick={() => { setError(''); setOpen(true); }}>{recovery ? 'Recover this PC' : changing ? 'Change master password' : 'Set master password'}</TextButton>
    {message && <p className="setting-detail" role="status">{message}</p>}
    {!open && (error || state?.error) && <InlineNotice tone="danger">{error || state?.error}</InlineNotice>}
    {open && <Dialog title={recovery ? 'Recover encrypted data' : changing ? 'Change master password' : 'Encrypt this PC'} closeDisabled={busy} onClose={close}>
      <form className="data-security-form" onSubmit={event => { event.preventDefault(); void save(); }}>
        {!recovery && <p className="setting-detail">Use at least 12 characters and keep the password in your password manager. {changing ? 'Changing it keeps your existing data and device connections.' : 'Ada will restart to encrypt existing data. Keep this PC running until it finishes.'}</p>}
        {state?.recoveryAvailable && !recovery && <label>Current master password<input type="password" autoComplete="current-password" value={current} onChange={event => setCurrent(event.target.value)} disabled={busy} required /></label>}
        <label>{recovery ? 'Master password' : changing ? 'New master password' : 'Master password'}<input type="password" autoComplete={recovery ? 'current-password' : 'new-password'} value={password} onChange={event => setPassword(event.target.value)} disabled={busy} minLength={12} maxLength={1024} required /></label>
        {!recovery && <label>Confirm master password<input type="password" autoComplete="new-password" value={confirm} onChange={event => setConfirm(event.target.value)} disabled={busy} minLength={12} maxLength={1024} required /></label>}
        {error && <InlineNotice tone="danger">{error}</InlineNotice>}
        <footer><TextButton disabled={busy} onClick={close}>Cancel</TextButton><TextButton type="submit" className="dialog-primary" disabled={busy}>{busy ? 'Preparing…' : recovery ? 'Recover and restart' : changing ? 'Change password' : 'Encrypt and restart'}</TextButton></footer>
      </form>
    </Dialog>}
  </section>;
}
