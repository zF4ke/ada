import { useEffect, useState } from 'react';
import type { ManagementState } from '../../../../packages/protocol/src/devices.ts';
import { InlineNotice } from './design-system/components.tsx';

type StartupKey = 'clientAtLogin' | 'serverAtLogin';

/** Windows sign-in entries for the installed Ada components. */
export function StartupSettings() {
  const [management, setManagement] = useState<ManagementState>();
  const [saving, setSaving] = useState<StartupKey>(), [error, setError] = useState(false);
  useEffect(() => { void window.ada.management().then(setManagement).catch(() => {}); }, []);
  if (!management || !management.components.client && !management.components.server) return null;
  const change = (key: StartupKey, value: boolean) => {
    const previous = management, next = { clientAtLogin: management.clientAtLogin, serverAtLogin: management.serverAtLogin, [key]: value };
    setManagement({ ...management, ...next }); setSaving(key); setError(false);
    void window.ada.configureManagement(next).catch(() => { setManagement(previous); setError(true); }).finally(() => setSaving(undefined));
  };
  const toggle = (key: StartupKey, label: string) => <label><input type="checkbox" role="switch" className="ui-switch" checked={management[key]}
    disabled={Boolean(saving)} aria-busy={saving === key} onChange={event => change(key, event.target.checked)} />{label}</label>;
  return <section className="window-settings" aria-label="Startup">
    {management.components.client && toggle('clientAtLogin', 'Open Ada when I sign in')}
    {management.components.server && toggle('serverAtLogin', 'Start the server when I sign in, so tasks and reminders keep running')}
    {error && <InlineNotice tone="danger">Could not save the startup setting. Try again.</InlineNotice>}
  </section>;
}
