import { useEffect, useRef, useState } from 'react';
import { shortcutActions, keyboardBinding, navigationBinding, navigationLabels, shortcutLabels, type ShortcutAction, type NavigationShortcuts } from '../../../../packages/protocol/src/navigation.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';

export function NavigationShortcutSettings() {
  const [shortcuts, setShortcuts] = useState<NavigationShortcuts>({});
  const [recording, setRecording] = useState<ShortcutAction>(), [busy, setBusy] = useState(true), [error, setError] = useState('');
  const [pending, setPending] = useState(new Set<ShortcutAction | 'reset'>());
  const saved = useRef<NavigationShortcuts>({}), writes = useRef(Promise.resolve());
  useEffect(() => {
    let current = true;
    void window.ada.state().then(state => { if (current) { saved.current = state.local.navigationShortcuts ?? {}; setShortcuts(saved.current); } })
      .catch(() => { if (current) setError('Could not read shortcuts. Reopen Settings to try again.'); })
      .finally(() => { if (current) setBusy(false); });
    return () => { current = false; };
  }, []);
  function save(destination?: ShortcutAction, binding?: string | null) {
    const key = destination ?? 'reset';
    setPending(value => new Set(value).add(key)); setError('');
    const write = writes.current.then(async () => {
      const next = destination ? { ...saved.current, [destination]: binding! } : {};
      await window.ada.setNavigationShortcuts(next); saved.current = next; setShortcuts(next);
      setRecording(value => !destination || value === destination ? undefined : value);
    });
    writes.current = write.catch(() => {});
    void write.catch(error => setError(error instanceof Error ? error.message : 'Could not save shortcuts.'))
      .finally(() => setPending(value => { const next = new Set(value); next.delete(key); return next; }));
  }
  return <section className="navigation-shortcut-settings" aria-label="Keyboard shortcuts"><h4 className="settings-section-title"><Icon name="keyboard" />Keyboard shortcuts</h4>
      <div className="navigation-shortcut-list">{shortcutActions.map(destination => <div key={destination} className="navigation-shortcut-row"><span>{({ ...navigationLabels, ...shortcutLabels })[destination]}</span>
        <TextButton disabled={busy || pending.has(destination) || pending.has('reset')} aria-label={`Record ${({ ...navigationLabels, ...shortcutLabels })[destination]} shortcut`} aria-pressed={recording === destination} data-recording-shortcut={recording === destination} onClick={() => { setRecording(destination); setError(''); }} onKeyDown={event => {
          if (recording !== destination) return;
          event.preventDefault(); event.stopPropagation();
          if (event.key === 'Escape') { setRecording(undefined); return; }
          const binding = keyboardBinding(event);
          if (binding && !event.repeat) save(destination, binding);
        }}>{recording === destination ? 'Press shortcut…' : navigationBinding(destination, shortcuts) ?? 'Not assigned'}</TextButton>
        <TextButton disabled={busy || pending.has(destination) || pending.has('reset') || !navigationBinding(destination, shortcuts)} aria-label={`Clear ${({ ...navigationLabels, ...shortcutLabels })[destination]} shortcut`} onClick={() => save(destination, null)}>Clear</TextButton>
      </div>)}</div>
      <p className="setting-detail">Use Ctrl or Alt with a letter, number or F key. Escape cancels recording.</p>
      <TextButton disabled={busy || pending.has('reset')} onClick={() => save()}>Reset view shortcuts</TextButton>
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
  </section>;
}
