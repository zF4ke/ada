import { useEffect, useState } from 'react';
import { InlineNotice } from './design-system/components.tsx';

export function WindowSettings({ autoHide }: { autoHide: boolean }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState(false);
  const [checked, setChecked] = useState(autoHide);
  useEffect(() => { setChecked(autoHide); }, [autoHide]);
  return <section className="window-settings">
    <label><input type="checkbox" role="switch" className="ui-switch" checked={checked} disabled={saving} onChange={event => {
      const value = event.target.checked; setChecked(value); setSaving(true); setError(false);
      void window.ada.setAutoHide(value).catch(() => { setChecked(autoHide); setError(true); }).finally(() => setSaving(false));
    }} />Hide Ada when it loses focus</label>
    {error && <InlineNotice tone="danger">Could not save the window setting. Try again.</InlineNotice>}
  </section>;
}
