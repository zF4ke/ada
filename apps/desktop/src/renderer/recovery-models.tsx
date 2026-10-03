import { useEffect, useState } from 'react';
import { allModelChoices, type ModelConfiguration } from '../../../../packages/protocol/src/models.ts';
import { Disclosure } from './design-system/disclosure.tsx';
import { InlineNotice } from './design-system/components.tsx';
import { notifyModelSettingsChanged } from './model-settings-events.ts';

function Review({ checkpointId, onBusy }: { checkpointId: string; onBusy(value: boolean): void }) {
  const [preview, setPreview] = useState<{ configuration: ModelConfiguration; expected: string }>();
  const [busy, setBusy] = useState(false), [done, setDone] = useState(false), [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current = true;
    void window.ada.previewModelRestore(checkpointId).then(value => { if (current) { setPreview(value); setError(undefined); } },
      () => { if (current) setError('Could not load saved model settings.'); });
    return () => { current = false; };
  }, [checkpointId, revision]);
  async function restore() {
    if (!preview || busy) return;
    setBusy(true); onBusy(true); setError(undefined);
    try { await window.ada.restoreModels(checkpointId, preview.expected); notifyModelSettingsChanged(); setDone(true); }
    catch { setPreview(undefined); setError('Could not restore settings. Review again to check current settings and available models.'); }
    finally { setBusy(false); onBusy(false); }
  }
  const name = (id: string) => allModelChoices.find(choice => choice.id === id)?.name ?? id;
  return <div className="recovery-models-body" aria-busy={busy}>
    {done ? <p role="status">Model settings restored.</p> : <>
      <p>Restore model choices and memory indexing. Keeps current sign-ins and billing restrictions.</p>
      {preview ? <dl><div><dt>Default</dt><dd>{name(preview.configuration.selected)}</dd></div>
        <div><dt>Enabled models</dt><dd><ul>{preview.configuration.routes.map(route => <li key={route.model}>{name(route.model)} <span className="recovery-description">({route.charging})</span></li>)}</ul></dd></div>
        <div><dt>Memory indexing</dt><dd>{preview.configuration.embedding?.model ?? 'Off'}</dd></div></dl> : !error && <p role="status">Loading saved settings…</p>}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      <div className="recovery-restore-actions">{error && <button disabled={busy} onClick={() => setRevision(value => value + 1)}>Review again</button>}
        <button disabled={busy || !preview} onClick={() => void restore()}>{busy ? 'Restoring…' : 'Restore model settings'}</button></div>
    </>}
  </div>;
}

export function RestoreModels({ checkpointId, onBusy }: { checkpointId: string; onBusy(value: boolean): void }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  return <Disclosure className="recovery-models" title="Model settings" open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
    <Review checkpointId={checkpointId} onBusy={value => { setBusy(value); onBusy(value); }} />
  </Disclosure>;
}
