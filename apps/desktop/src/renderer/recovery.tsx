import { useEffect, useRef, useState } from 'react';
import type { CheckpointEntry } from '../../../../packages/protocol/src/recovery.ts';
import { ViewTitle, EmptyState, Icon, IconButton, InlineNotice, Spinner } from './design-system/components.tsx';
import { AnimatePresence } from 'motion/react';
import { Panel } from './design-system/panel.tsx';
import './recovery.css';
import { RestoreMemory } from './recovery-restore.tsx';
import { RuntimeRecovery } from './recovery-runtime.tsx';
import { RecoveryUpdates } from './recovery-updates.tsx';

function size(bytes: number) { return bytes < 1_000_000 ? `${Math.ceil(bytes / 1000)} KB` : `${(bytes / 1_000_000).toLocaleString(undefined, { maximumFractionDigits: 1 })} MB`; }
export function Recovery() {
  const [entries, setEntries] = useState<CheckpointEntry[]>();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>(), [notice, setNotice] = useState<string>();
  const pendingId = useRef<string>(undefined);
  const [removing, setRemoving] = useState<string>();
  const [restoring, setRestoring] = useState<string>();
  const refresh = async () => { setEntries(await window.ada.checkpoints()); };
  useEffect(() => {
    let alive = true;
    void window.ada.checkpoints().then(value => { if (alive) setEntries(value); }).catch(() => { if (alive) setError('Could not load checkpoints.'); });
    return () => { alive = false; };
  }, []);
  async function create() {
    if (busy) return;
    setBusy(true); setError(undefined); setNotice(undefined);
    pendingId.current ??= crypto.randomUUID();
    try {
      const point = await window.ada.createCheckpoint(pendingId.current);
      pendingId.current = undefined;
      setNotice(point.retentionWarning ?? 'Checkpoint saved and verified.');
      await refresh();
    } catch { setError('Could not finish the checkpoint. Try again.'); }
    finally { setBusy(false); }
  }
  async function pin(entry: CheckpointEntry) {
    setBusy(true); setError(undefined);
    try { await window.ada.pinCheckpoint(entry.id, !entry.pinned); await refresh(); }
    catch { setError('Could not update this checkpoint.'); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    setBusy(true); setError(undefined);
    try { await window.ada.removeCheckpoint(id); setRemoving(undefined); setNotice(undefined); await refresh(); }
    catch { setError('Could not delete this checkpoint.'); }
    finally { setBusy(false); }
  }
  return <div className="recovery-content">
    <header className="view-heading recovery-page-heading"><ViewTitle icon="checkpoint">Recovery</ViewTitle></header>
    <RecoveryUpdates />
    <RuntimeRecovery />
    <RuntimeRecovery engine />
    <div className="recovery-heading"><h2><Icon name="checkpoint" />Checkpoints</h2><button className="recovery-create" disabled={busy} onClick={() => void create()}>
      <Icon name={busy ? 'refresh' : 'checkpoint'} className={busy ? 'recovery-working' : ''} />{busy ? 'Working…' : 'Create checkpoint'}
    </button></div>
    <p className="recovery-description">Keeps a recovery fallback and your pinned copies.</p>
    {error && <InlineNotice tone="danger"><span>{error}</span><button disabled={busy} onClick={() => {
      if (pendingId.current) void create(); else { setError(undefined); void refresh().catch(() => setError('Could not load checkpoints.')); }
    }}>Retry</button></InlineNotice>}
    {notice && <p className="recovery-notice" role="status"><Icon name="check" />{notice}</p>}
    {!entries && !error && <p className="recovery-empty" role="status"><Spinner />Checking local copies…</p>}
    {entries?.length === 0 && <EmptyState icon="checkpoint" title="Keep a recovery copy">Create a checkpoint before a large change. Ada verifies it and keeps your pinned copies.</EmptyState>}
    {Boolean(entries?.length) && <ul className="recovery-list" aria-label="Saved checkpoints">{entries!.map(entry => <li key={entry.id}><div className="recovery-row">
      <Icon name="checkpoint" className={entry.error ? 'recovery-invalid' : 'recovery-verified'} />
      <div className="recovery-record"><span>{entry.checkpoint ? new Date(entry.checkpoint.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Unavailable checkpoint'}</span>
        <small className={entry.deletedRecords ? 'recovery-retained' : ''}>{entry.error ?? (entry.deletedRecords ? 'Contains deleted memory' : `${size(entry.checkpoint!.database.bytes + entry.checkpoint!.assets.reduce((sum, asset) => sum + asset.bytes, 0))} / Verified`)}</small>
      </div>
      <IconButton icon="pin" label={entry.pinned ? 'Unpin checkpoint' : 'Pin checkpoint'} aria-pressed={entry.pinned} disabled={busy || Boolean(entry.error)} onClick={() => void pin(entry)} />
      <IconButton icon="history" label="Restore memory from checkpoint" disabled={busy || Boolean(entry.error)} aria-expanded={restoring === entry.id} onClick={() => { setRemoving(undefined); setRestoring(current => current === entry.id ? undefined : entry.id); }} />
      <IconButton icon="trash" label="Delete checkpoint" disabled={busy} aria-expanded={removing === entry.id} onClick={() => { setRestoring(undefined); setRemoving(current => current === entry.id ? undefined : entry.id); }} />
      </div><AnimatePresence>{removing === entry.id && <Panel key="remove" className="recovery-confirm" role="group" aria-label="Confirm checkpoint deletion">
        <span>Delete this {entry.pinned ? 'pinned ' : ''}checkpoint?</span><button disabled={busy} onClick={() => setRemoving(undefined)}>Cancel</button><button className="recovery-delete" disabled={busy} onClick={() => void remove(entry.id)}>Delete</button>
      </Panel>}</AnimatePresence>
      <AnimatePresence>{restoring === entry.id && <RestoreMemory key={entry.id} checkpointId={entry.id} onBusy={setBusy} onCancel={() => setRestoring(undefined)} onRestored={() => { void refresh().catch(() => setError('Could not refresh checkpoints.')); }} />}</AnimatePresence>
    </li>)}</ul>}
  </div>;
}
