import { useEffect, useId, useRef, useState } from 'react';
import { InlineNotice } from './design-system/components.tsx';
import { modelConfigurationError } from './model-configuration-mutations.ts';

export function ModelWebSearch({ checked, busy, save }: { checked: boolean; busy: boolean; save(value: boolean): Promise<void> }) {
  const [enabled, setEnabled] = useState(checked), [saving, setSaving] = useState(false), [error, setError] = useState('');
  const pending = useRef(false), description = useId();
  useEffect(() => { if (!saving) setEnabled(checked); }, [checked, saving]);
  return <div className="model-web-search">
    <label className="setting-toggle"><input type="checkbox" role="switch" className="ui-switch" checked={enabled} disabled={busy || saving} aria-busy={saving} aria-describedby={description} onChange={event => {
      if (pending.current) return;
      const value = event.target.checked; pending.current = true; setEnabled(value); setSaving(true); setError('');
      void save(value).catch(error => { setEnabled(checked); setError(modelConfigurationError(error, 'Could not save Web search. Try again.')); }).finally(() => { pending.current = false; setSaving(false); });
    }} />Web search</label>
    <p className="setting-detail" id={description}>Uses Codex's web service with the current task context.</p>
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
  </div>;
}
