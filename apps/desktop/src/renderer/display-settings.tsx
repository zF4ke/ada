import { useEffect, useState } from 'react';
import { defaultDisplay, type DisplayPreferences } from '../../../../packages/protocol/src/display.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import './display-settings.css';

function PercentageSteps({ label, value, minimum, maximum, step, disabled, change }: { label: string; value: number; minimum: number; maximum: number; step: number; disabled: boolean; change(value: number): void }) {
  return <div className="display-steps" role="group" aria-label={label}>
    <TextButton aria-label={`Decrease ${label.toLowerCase()}`} disabled={disabled || value <= minimum} onClick={() => change(value - step)}>−</TextButton>
    <output aria-live="polite">{value}%</output>
    <TextButton aria-label={`Increase ${label.toLowerCase()}`} disabled={disabled || value >= maximum} onClick={() => change(value + step)}>+</TextButton>
    <TextButton className="display-reset" disabled={disabled || value === 100} onClick={() => change(100)}>Reset</TextButton>
  </div>;
}

export function DisplaySettings() {
  const [value, setValue] = useState<DisplayPreferences>(defaultDisplay), [busy, setBusy] = useState(true), [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    let current = true; setBusy(true); setError('');
    const unsubscribe = window.ada.subscribe(state => { if (current) setValue(state.local.display ?? defaultDisplay); });
    void window.ada.displaySettings().then(value => { if (current) { setValue(value); setLoaded(true); } }, () => { if (current) setError('Could not read display settings.'); }).finally(() => { if (current) setBusy(false); });
    return () => { current = false; unsubscribe(); };
  }, [retry]);
  async function save(next: DisplayPreferences) {
    const previous = value; setValue(next); setBusy(true); setError('');
    try { setValue(await window.ada.setDisplaySettings(next)); }
    catch { setValue(previous); setError('Could not save display settings. Your previous settings are still active.'); }
    finally { setBusy(false); }
  }
  return <section className="display-settings" aria-label="Display settings">
    <h3 className="settings-section-title"><Icon name="screen" />Display</h3>
    <div className="display-setting"><div><h4>Window size</h4><p className="setting-detail">{value.fitToContent ? 'Scales the width and height limit together.' : 'Scales width and height together, keeping the same proportions.'}</p></div>
      <PercentageSteps label="Window size" value={value.windowSize} minimum={70} maximum={150} step={10} disabled={busy || !loaded} change={windowSize => void save({ ...value, windowSize })} />
      <label className="setting-toggle"><input className="ui-switch" type="checkbox" role="switch" checked={value.fitToContent} disabled={busy || !loaded} onChange={event => void save({ ...value, fitToContent: event.target.checked })} />Fit window to content</label>
    </div>
    <div className="display-setting"><div><h4>Interface scale</h4><p className="setting-detail">Resize text, icons and controls together.</p></div>
      <PercentageSteps label="Interface scale" value={value.interfaceScale} minimum={75} maximum={200} step={5} disabled={busy || !loaded} change={interfaceScale => void save({ ...value, interfaceScale })} />
    </div>
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {!loaded && !busy && <TextButton onClick={() => setRetry(value => value + 1)}>Retry display settings</TextButton>}
  </section>;
}
