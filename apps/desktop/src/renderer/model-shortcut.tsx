import { useState } from 'react';
import { Icon, InlineNotice } from './design-system/components.tsx';

export function ModelShortcut({ shortcut, busy }: { shortcut?: string; busy: boolean }) {
  const [recording, setRecording] = useState(false);
  const [shortcutError, setShortcutError] = useState('');
  const [saving, setSaving] = useState(false);
  function recordShortcut(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (!recording || saving) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Escape') { setRecording(false); setShortcutError(''); return; }
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(event.key) || event.repeat) return;
    const key = event.code === 'Space' ? 'Space' : /^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : /^Digit[0-9]$/.test(event.code) ? event.code.slice(5) : /^F(?:[1-9]|1[0-2])$/.test(event.code) ? event.code : '';
    if (event.metaKey) { setShortcutError('Windows-key shortcuts are reserved by Windows. Use Ctrl or Alt.'); return; }
    if (!key || !(event.ctrlKey || event.altKey)) { setShortcutError('Use Ctrl or Alt with a letter, number, Space, or F key.'); return; }
    const accelerator = `${event.ctrlKey ? 'Control+' : ''}${event.altKey ? 'Alt+' : ''}${event.metaKey ? 'Super+' : ''}${event.shiftKey ? 'Shift+' : ''}${key}`;
    setSaving(true);
    void (async () => {
      try { await window.ada.setShortcut(accelerator); setRecording(false); setShortcutError(''); }
      catch (failure) { setShortcutError(failure instanceof Error ? failure.message.split('Error: ').at(-1)! : 'Could not save that shortcut.'); }
      finally { setSaving(false); }
    })();
  }
  return (
      <section className="model-shortcut section-card"><span className="section-card-title"><Icon name="key" />Keyboard shortcut<small>Open Ada from anywhere</small></span><button className="text-button" type="button" disabled={busy || saving} aria-busy={saving} aria-label="Record shortcut to open Ada" aria-pressed={recording}
        onClick={() => { setRecording(true); setShortcutError(''); }} onKeyDown={recordShortcut}>{recording ? 'Press shortcut…' : (shortcut ?? 'Ctrl+Shift+Space').replaceAll('Control+', 'Ctrl+').replaceAll('Super+', 'Win+')}</button>
        {recording && <p className="shortcut-help">Press Escape to cancel.</p>}
        {shortcutError && <InlineNotice tone="warning">{shortcutError}</InlineNotice>}
      </section>
  );
}
