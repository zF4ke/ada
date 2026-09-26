import { useEffect, useRef, useState } from 'react';
import type { RestoreResult } from '../../../../packages/protocol/src/recovery.ts';
import { Panel } from './design-system/panel.tsx';
import { InlineNotice } from './design-system/components.tsx';
import { RestoreModels } from './recovery-models.tsx';

export function RestoreMemory({ checkpointId, onCancel, onBusy, onRestored }: { checkpointId: string; onCancel(): void; onBusy(busy: boolean): void; onRestored(): void }) {
  const [preview, setPreview] = useState<Omit<RestoreResult, 'id' | 'checkpointId'>>();
  const [result, setResult] = useState<RestoreResult>();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const [settingsBusy, setSettingsBusy] = useState(false);
  const identity = useRef<string>(undefined), heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus(); let alive = true;
    void window.ada.previewRestore(checkpointId).then(value => { if (alive) setPreview(value); }, () => { if (alive) setError('Could not review this checkpoint. Close the review and try again.'); });
    return () => { alive = false; };
  }, [checkpointId]);
  async function restore() {
    if (busy || settingsBusy) return;
    identity.current ??= crypto.randomUUID();
    setBusy(true); onBusy(true); setError(undefined);
    try { setResult(await window.ada.restoreMemory(identity.current, checkpointId)); onRestored(); }
    catch { setError('Restore could not finish. Try again to check or complete it.'); }
    finally { setBusy(false); onBusy(false); }
  }
  return <Panel className="recovery-restore" role="group" aria-label="Restore memory" aria-busy={busy}>
    <h3 tabIndex={-1} ref={heading}>{result ? 'Memory restored' : 'Restore memory?'}</h3>
    {!result && <>
      <p>Keeps later messages, their corrections, and task outcomes. Stops and deletions remain in effect.</p>
      <p className="recovery-description">App version and model settings stay as they are. A new checkpoint is saved first.</p>
      {preview ? <dl><div><dt>Memory to restore</dt><dd>{preview.restored}</dd></div><div><dt>Interpretations to withdraw</dt><dd>{preview.withdrawn}</dd></div></dl> : !error && <p role="status">Reviewing memory…</p>}
    </>}
    {result && <p role="status">{result.restored} restored, {result.withdrawn} withdrawn.</p>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    <div className="recovery-restore-actions"><button disabled={busy || settingsBusy} onClick={onCancel}>{result ? 'Done' : 'Cancel'}</button>
      {!result && <button disabled={!preview || busy || settingsBusy} onClick={() => void restore()}>{busy ? 'Restoring…' : 'Restore memory'}</button>}
    </div>
    {!busy && <RestoreModels checkpointId={checkpointId} onBusy={value => { setSettingsBusy(value); onBusy(value); }} />}
  </Panel>;
}
