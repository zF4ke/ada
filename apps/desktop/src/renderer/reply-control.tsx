import { useState } from 'react';
import { Icon } from './design-system/components.tsx';

/** The source stays saved. Stop ends only its pending interpretation. */
export function StopReply({ commandId, compact = false }: { commandId: string; compact?: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(false);
  return <span className="reply-control">
    <button type="button" className={compact ? 'icon-button' : 'text-button'} aria-label="Stop reply" title="Stop reply" disabled={busy}
      onClick={() => {
        setBusy(true); setError(false);
        void window.ada.stopInput(commandId).catch(() => setError(true)).finally(() => setBusy(false));
      }}><Icon name="stop" />{!compact && (busy ? 'Stopping…' : 'Stop')}</button>
    {error && <small role="alert">Could not stop. Try again.</small>}
  </span>;
}
