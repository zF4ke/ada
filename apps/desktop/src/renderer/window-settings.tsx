import { useEffect, useState } from 'react';
import { InlineNotice } from './design-system/components.tsx';

export function WindowSettings({ autoHide, openExpanded }: { autoHide: boolean; openExpanded: boolean }) {
  const [savingHide, setSavingHide] = useState(false), [savingExpanded, setSavingExpanded] = useState(false), [error, setError] = useState(false);
  const [checked, setChecked] = useState(autoHide);
  useEffect(() => { if (!savingHide) setChecked(autoHide); }, [autoHide, savingHide]);
  const [expanded, setExpanded] = useState(openExpanded);
  useEffect(() => { if (!savingExpanded) setExpanded(openExpanded); }, [openExpanded, savingExpanded]);
  return <section className="window-settings">
    <label><input type="checkbox" role="switch" className="ui-switch" checked={checked} disabled={savingHide} aria-busy={savingHide} onChange={event => {
      const value = event.target.checked; setChecked(value); setSavingHide(true); setError(false);
      void window.ada.setAutoHide(value).catch(() => { setChecked(autoHide); setError(true); }).finally(() => setSavingHide(false));
    }} />Hide Ada when it loses focus</label>
    <label><input type="checkbox" role="switch" className="ui-switch" checked={expanded} disabled={savingExpanded} aria-busy={savingExpanded} onChange={event => {
      const value = event.target.checked; setExpanded(value); setSavingExpanded(true); setError(false);
      void window.ada.setOpenExpanded(value).catch(() => { setExpanded(openExpanded); setError(true); }).finally(() => setSavingExpanded(false));
    }} />Open expanded</label>
    {error && <InlineNotice tone="danger">Could not save the window setting. Try again.</InlineNotice>}
  </section>;
}
