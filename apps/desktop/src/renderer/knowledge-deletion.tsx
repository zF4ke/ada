import { useEffect, useRef, useState } from 'react';
import type { DeletionPreview, DeletionRequest, DeletionResult } from '../../../../packages/protocol/src/deletion.ts';
import { InlineNotice } from './design-system/components.tsx';
import { Panel } from './design-system/panel.tsx';

export function KnowledgeDeletion({ root, onCancel, onDeleted }: { root: string; onCancel(): void; onDeleted(): void }) {
  const [preview, setPreview] = useState<DeletionPreview>();
  const [result, setResult] = useState<DeletionResult>();
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  const request = useRef<DeletionRequest>(undefined);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    let alive = true;
    void window.ada.previewDeletion([root]).then(value => { if (alive) setPreview(value); }, () => { if (alive) setError('Could not review deletion. Close this review and try again.'); });
    return () => { alive = false; };
  }, [root]);
  async function erase() {
    if (!preview || busy) return;
    setBusy(true); setError(undefined);
    request.current ??= { id: crypto.randomUUID(), roots: preview.roots, fingerprint: preview.fingerprint };
    try { const value = await window.ada.eraseKnowledge(request.current); setResult(value); onDeleted(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not finish deletion. Try again.'); }
    finally { setBusy(false); }
  }
  return <Panel className="knowledge-deletion" role="group" aria-label="Delete source" aria-busy={busy}>
    <h3 tabIndex={-1} ref={heading}>{result ? 'Source deleted' : 'Delete this source?'}</h3>
    {!result && <>
      {!preview && !error && <p role="status">Checking connected memory…</p>}
      {preview && <>
        <p>Permanently removes this source and the memory derived from it.</p>
        <dl className="deletion-counts"><div><dt>Memory records</dt><dd>{preview.records}</dd></div>
          {preview.replies > 0 && <div><dt>Replies cleared</dt><dd>{preview.replies}</dd></div>}
          {(preview.applications ?? 0) > 0 && <div><dt>Toolkit apps and their data</dt><dd>{preview.applications}</dd></div>}
          {preview.tasks > 0 && <div><dt>Tasks stopped and cleared</dt><dd>{preview.tasks}</dd></div>}
          {(preview.schedules ?? 0) > 0 && <div><dt>Schedules cancelled and cleared</dt><dd>{preview.schedules}</dd></div>}
          {preview.assets > 0 && <div><dt>Stored files removed</dt><dd>{preview.assets}</dd></div>}
        </dl>
        <p className="deletion-note">Affected task workspaces are removed. Older checkpoints and files outside Ada remain separate copies.</p>
      </>}
    </>}
    {result && <>
      <p role="status">{result.complete ? 'Removed from memory and future context.' : 'Memory removed. Stored file cleanup needs another attempt.'}</p>
      {result.affectedCheckpoints.length > 0 && <p>Older checkpoints may still contain it. <button className="deletion-link" onClick={() => void window.ada.navigate('recovery')}>Review checkpoints</button></p>}
    </>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    <div className="deletion-actions">
      <button disabled={busy} onClick={onCancel}>{result ? 'Done' : 'Cancel'}</button>
      {(!result || !result.complete) && <button className="deletion-confirm" disabled={!preview || busy} onClick={() => void erase()}>{busy ? 'Deleting…' : result ? 'Retry cleanup' : 'Delete permanently'}</button>}
    </div>
  </Panel>;
}
