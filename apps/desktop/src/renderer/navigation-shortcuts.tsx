import { useEffect, useState } from 'react';
import { shortcutActions, keyboardBinding, navigationBinding, navigationLabels, shortcutLabels, type ShortcutAction, type NavigationShortcuts } from '../../../../packages/protocol/src/navigation.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';

export function NavigationShortcutSettings() {
  const [shortcuts, setShortcuts] = useState<NavigationShortcuts>({});
  const [recording, setRecording] = useState<ShortcutAction>(), [busy, setBusy] = useState(true), [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void window.ada.state().then(state => { if (current) setShortcuts(state.local.navigationShortcuts ?? {}); })
      .catch(() => { if (current) setError('Could not read shortcuts. Reopen Settings to try again.'); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, []);
  async function save(next: NavigationShortcuts) {
    setBusy(true); setError('');
    try { await window.ada.setNavigationShortcuts(next); setShortcuts(next); setRecording(undefined); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not save shortcuts.'); }
    finally { setBusy(false); }
  }
  return <section className="navigation-shortcut-settings" aria-label="Keyboard shortcuts"><h4 className="settings-section-title"><Icon name="keyboard" />Keyboard shortcuts</h4>
      <div className="navigation-shortcut-list">{shortcutActions.map(destination => <div key={destination} className="navigation-shortcut-row"><span>{({ ...navigationLabels, ...shortcutLabels })[destination]}</span>
        <TextButton disabled={busy} aria-label={`Record ${({ ...navigationLabels, ...shortcutLabels })[destination]} shortcut`} aria-pressed={recording === destination} data-recording-shortcut={recording === destination} onClick={() => { setRecording(destination); setError(''); }} onKeyDown={event => {
          if (recording !== destination) return;
          event.preventDefault(); event.stopPropagation();
          if (event.key === 'Escape') { setRecording(undefined); return; }
          const binding = keyboardBinding(event);
          if (binding && !event.repeat) void save({ ...shortcuts, [destination]: binding });
        }}>{recording === destination ? 'Press shortcut…' : navigationBinding(destination, shortcuts) ?? 'Not assigned'}</TextButton>
        <TextButton disabled={busy || !navigationBinding(destination, shortcuts)} aria-label={`Clear ${({ ...navigationLabels, ...shortcutLabels })[destination]} shortcut`} onClick={() => void save({ ...shortcuts, [destination]: null })}>Clear</TextButton>
      </div>)}</div>
      <p className="setting-detail">Use Ctrl or Alt with a letter, number or F key. Escape cancels recording.</p>
      <TextButton disabled={busy} onClick={() => void save({})}>Reset view shortcuts</TextButton>
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
  </section>;
}
