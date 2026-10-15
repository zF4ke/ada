import { useEffect, useState } from 'react';
import { InlineNotice } from './design-system/components.tsx';

export function WindowSettings({ autoHide, openExpanded }: { autoHide: boolean; openExpanded: boolean }) {
  const [saving, setSaving] = useState(false), [error, setError] = useState(false);
  const [checked, setChecked] = useState(autoHide);
  useEffect(() => { setChecked(autoHide); }, [autoHide]);
  const [expanded, setExpanded] = useState(openExpanded);
  useEffect(() => { setExpanded(openExpanded); }, [openExpanded]);
  return <section className="window-settings">
    <label><input type="checkbox" role="switch" className="ui-switch" checked={checked} disabled={saving} onChange={event => {
      const value = event.target.checked; setChecked(value); setSaving(true); setError(false);
      void window.ada.setAutoHide(value).catch(() => { setChecked(autoHide); setError(true); }).finally(() => setSaving(false));
    }} />Hide Ada when it loses focus</label>
    <label><input type="checkbox" role="switch" className="ui-switch" checked={expanded} disabled={saving} onChange={event => {
      const value = event.target.checked; setExpanded(value); setSaving(true); setError(false);
      void window.ada.setOpenExpanded(value).catch(() => { setExpanded(openExpanded); setError(true); }).finally(() => setSaving(false));
    }} />Open expanded</label>
    {error && <InlineNotice tone="danger">Could not save the window setting. Try again.</InlineNotice>}
  </section>;
}
