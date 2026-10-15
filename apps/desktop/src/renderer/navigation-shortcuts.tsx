import { useState } from 'react';
import { shortcutActions, keyboardBinding, navigationBinding, navigationLabels, shortcutLabels, type ShortcutAction, type NavigationShortcuts } from '../../../../packages/protocol/src/navigation.ts';
import { Dialog } from './design-system/dialog.tsx';
import { InlineNotice, TextButton } from './design-system/components.tsx';

export function NavigationShortcutSettings() {
  const [open, setOpen] = useState(false), [shortcuts, setShortcuts] = useState<NavigationShortcuts>({});
  const [recording, setRecording] = useState<ShortcutAction>(), [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function show() {
    setError(''); setBusy(true);
    try { setShortcuts((await window.ada.state()).local.navigationShortcuts ?? {}); setOpen(true); }
    catch { setError('Could not read shortcuts. Try again.'); }
    finally { setBusy(false); }
  }
  async function save(next: NavigationShortcuts) {
    setBusy(true); setError('');
    try { await window.ada.setNavigationShortcuts(next); setShortcuts(next); setRecording(undefined); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not save shortcuts.'); }
    finally { setBusy(false); }
  }
  return <section className="navigation-shortcut-settings"><div className="model-shortcut"><span>Switch views</span><TextButton disabled={busy} onClick={() => void show()}>View shortcuts</TextButton></div>
    {open && <Dialog title="View shortcuts" onClose={() => { setOpen(false); setRecording(undefined); }}>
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
    </Dialog>}
    {!open && error && <InlineNotice tone="danger">{error}</InlineNotice>}
  </section>;
}
