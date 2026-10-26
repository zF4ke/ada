import { useEffect, useState } from 'react';
import { defaultAlerts, type AlertPreferences, type AlertSound } from '../../../../packages/protocol/src/desktop-alerts.ts';
import { SelectField } from './design-system/select.tsx';
import { Icon, InlineNotice } from './design-system/components.tsx';
import { playAlertSound } from './alert-sound.ts';
import { BarSlider } from './design-system/bar-slider.tsx';
export { playAlertSound } from './alert-sound.ts';
export function useAlertSounds() { useEffect(() => window.ada.onAlertSound(({ sound, volume }) => { void playAlertSound(sound, volume).catch(error => console.error('Alert sound could not play.', error)); }), []); }
export function SoundSettings() {
  const [preferences, setPreferences] = useState<AlertPreferences>(defaultAlerts);
  const [saved, setSaved] = useState<AlertPreferences>();
  const [busy, setBusy] = useState(true), [error, setError] = useState('');
  async function load() { setBusy(true); setError(''); try { const value = await window.ada.alertSettings(); setPreferences(value); setSaved(value); } catch { setError('Sound settings could not be read. Try again.'); } finally { setBusy(false); } }
  useEffect(() => { void load(); }, []);
  async function save() { setBusy(true); setError(''); try { const value = await window.ada.setAlertSettings(preferences); setSaved(value); setPreferences(value); } catch { setError('Sound settings could not be saved. Your changes are still here.'); } finally { setBusy(false); } }
  const disabled = busy || !saved;
  const options = [{ value: 'chime', label: 'Chime' }, { value: 'pulse', label: 'Pulse' }, { value: 'none', label: 'No sound' }];
  return <section className="sound-settings" aria-label="Sound and notifications">
    <h3 className="settings-section-title"><Icon name="volume" />Sound</h3>
    <label><input type="checkbox" role="switch" className="ui-switch" checked={preferences.muted} disabled={disabled} onChange={event => setPreferences({ ...preferences, muted: event.target.checked })} />Mute alert sounds</label>
    <div className="sound-volume"><span>Volume</span><BarSlider label="Alert volume" value={preferences.volume} disabled={disabled} change={volume => setPreferences({ ...preferences, volume })} /><output aria-hidden="true">{preferences.volume}%</output></div>
    {(['tasks', 'messages'] as const).map(kind => { const field = kind === 'tasks' ? 'taskSound' : 'messageSound'; const label = kind === 'tasks' ? 'Task completion' : 'Ada messages'; return <div className="sound-setting" key={kind}>
      <label><input type="checkbox" role="switch" className="ui-switch" checked={preferences[kind]} disabled={disabled} onChange={event => setPreferences({ ...preferences, [kind]: event.target.checked })} />{label} notifications</label>
      <div className="sound-options"><SelectField hideLabel label={`${label} sound`} value={preferences[field]} options={options} disabled={disabled} onChange={sound => setPreferences({ ...preferences, [field]: sound as AlertSound })} />
      <button className="text-button" aria-label={`Preview ${label.toLowerCase()} sound`} disabled={disabled || preferences.muted || preferences.volume === 0 || preferences[field] === 'none'} onClick={() => { void playAlertSound(preferences[field], preferences.volume).catch(() => setError('Sound could not play. Check your audio output.')); }}>Preview</button></div>
    </div>; })}
    <p className="setting-detail">Notification switches do not mute sounds. Unread alerts appear in the window title.</p>
    <button className="text-button" disabled={disabled || JSON.stringify(saved) === JSON.stringify(preferences)} onClick={() => void save()}>Save sound settings</button>
    {!saved && !busy && <button className="text-button" onClick={() => void load()}>Retry sound settings</button>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
  </section>;
}
