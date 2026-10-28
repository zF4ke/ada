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
    }} />Codex web search</label>
    <p className="setting-detail" id={description}>Lets Codex search and read pages itself during tasks, on your subscription. Ada's Serper search stays available either way. OpenAI's search service sees the task's context.</p>
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
  </div>;
}
