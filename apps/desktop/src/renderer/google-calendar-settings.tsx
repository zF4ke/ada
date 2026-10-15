import { useEffect, useState } from 'react';
import type { CalendarState } from '../../../../packages/protocol/src/google-calendar.ts';
import { Dialog } from './design-system/dialog.tsx';
import { InlineNotice, TextButton } from './design-system/components.tsx';
import './google-calendar-settings.css';

export function GoogleCalendarSettings() {
  const [state, setState] = useState<CalendarState>(), [clientId, setId] = useState(''), [clientSecret, setSecret] = useState(''), [setup, setSetup] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    const refresh = () => { void window.ada.googleCalendar().then(value => { if (alive) setState(value); }).catch(() => { if (alive) setError('Calendar settings are unavailable.'); }); };
    refresh(); const timer = setInterval(refresh, 2000);
    return () => { alive = false; clearInterval(timer); };
  }, []);
  async function act(input: Parameters<typeof window.ada.googleCalendar>[0]) {
    setBusy(true); setError('');
    try { setState(await window.ada.googleCalendar(input)); setSecret(''); setId(''); if (input?.action === 'configure') setSetup(false); }
    catch { setError('Calendar connection failed. Check the Google configuration and try again.'); }
    finally { setBusy(false); }
  }
  return <section className="provider-connection calendar-settings" aria-label="Google Calendar connection">
    <div className="provider-heading"><h4>Google Calendar</h4><span role="status">{state?.authorizing ? 'Waiting for Google' : state?.connected ? 'Connected, read-only' : state ? 'Not connected' : error ? 'Unavailable' : 'Loading'}</span></div>
    <p className="setting-detail">Ada can read your calendar list and events. It cannot create, edit or delete events.</p>
    <TextButton onClick={() => setSetup(true)}>{state?.configured ? 'Edit Google configuration' : 'Set up Google Calendar'}</TextButton>
    {setup && <Dialog title="Google Calendar setup" onClose={() => setSetup(false)}><div className="calendar-settings">
      <p className="setting-detail">On the Ada server PC, enable the Google Calendar API in Google Cloud. Configure the OAuth consent screen and add your account as a test user if the app is in testing. Create a Desktop app OAuth client, then enter its credentials below. Sign in on this same PC when connecting.</p>
      <form className="provider-connect" onSubmit={event => { event.preventDefault(); void act({ action: 'configure', clientId, clientSecret }); }}>
        <label htmlFor="calendar-client-id">Google client ID</label><input id="calendar-client-id" autoComplete="off" value={clientId} onChange={event => setId(event.target.value)} disabled={busy} />
        <label htmlFor="calendar-client-secret">Google client secret</label><input id="calendar-client-secret" type="password" autoComplete="off" value={clientSecret} onChange={event => setSecret(event.target.value)} disabled={busy} />
        <TextButton type="submit" disabled={busy || !clientId || !clientSecret}>Save OAuth client</TextButton>
      </form>
      <p className="setting-detail">Credentials stay encrypted for your Windows account on the server. Calendar content you ask Ada to read can enter the task history and selected model context. Google testing grants may expire after seven days.</p>
      {error && <InlineNotice tone="warning">{error}</InlineNotice>}
    </div></Dialog>}
    <div className="calendar-actions"><TextButton disabled={busy || !state?.configured || state.authorizing} onClick={() => void act({ action: 'authorize' })}>{state?.connected ? 'Reconnect with Google' : 'Connect with Google'}</TextButton>{state?.configured && <TextButton disabled={busy} onClick={() => void act({ action: 'disconnect' })}>Disconnect</TextButton>}</div>
    {(error || state?.error) && <InlineNotice tone="warning">{error || state?.error}</InlineNotice>}
  </section>;
}
