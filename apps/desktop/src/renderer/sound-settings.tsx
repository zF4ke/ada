import { useEffect, useState } from 'react';
import { defaultAlerts, type AlertPreferences, type AlertSound, type AlertTone } from '../../../../packages/protocol/src/desktop-alerts.ts';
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
  const preview = (tone: AlertTone) => { void playAlertSound(tone, preferences.volume).catch(() => setError('Sound could not play. Check your audio output.')); };
  const options = [{ value: 'chime', label: 'Chime' }, { value: 'pulse', label: 'Pulse' }, { value: 'none', label: 'No sound' }];
  return <section className="sound-settings" aria-label="Sound and notifications">
    <h3 className="settings-section-title"><Icon name="volume" />Sound</h3>
    <label><input type="checkbox" role="switch" className="ui-switch" checked={preferences.muted} disabled={disabled} onChange={event => setPreferences({ ...preferences, muted: event.target.checked })} />Mute alert sounds</label>
    <div className="sound-volume"><span>Volume</span><BarSlider label="Alert volume" value={preferences.volume} disabled={disabled} change={volume => setPreferences({ ...preferences, volume })} /><output aria-hidden="true">{preferences.volume}%</output></div>
    {(['taskSound', 'messageSound'] as const).map(field => { const label = field === 'taskSound' ? 'Task completion' : 'Ada messages'; return <div className="sound-setting" key={field}>
      <span className="sound-setting-name">{label}</span>
      <div className="sound-options"><SelectField hideLabel label={`${label} sound`} value={preferences[field]} options={options} disabled={disabled} onChange={sound => setPreferences({ ...preferences, [field]: sound as AlertSound })} />
      <button className="text-button" aria-label={`Preview ${label.toLowerCase()} sound`} disabled={disabled || preferences.muted || preferences.volume === 0 || preferences[field] === 'none'} onClick={() => preview(preferences[field])}>Preview</button></div>
    </div>; })}
    <div className="sound-setting">
      <div className="sound-options"><label><input type="checkbox" role="switch" className="ui-switch" checked={preferences.reminders} disabled={disabled} onChange={event => setPreferences({ ...preferences, reminders: event.target.checked })} />Reminder popups</label>
      <button className="text-button" aria-label="Preview reminder sound" disabled={disabled || preferences.muted || preferences.volume === 0} onClick={() => preview('reminder')}>Preview</button></div>
    </div>
    <p className="setting-detail">Reminders appear in the corner of your screen and ring twice. Other alerts play their sound and add to the taskbar count.</p>
    <button className="text-button" disabled={disabled || JSON.stringify(saved) === JSON.stringify(preferences)} onClick={() => void save()}>Save sound settings</button>
    {!saved && !busy && <button className="text-button" onClick={() => void load()}>Retry sound settings</button>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
  </section>;
}
