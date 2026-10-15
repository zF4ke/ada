import { useEffect } from 'react';
import { navigationShortcut, type ShortcutAction, type NavigationShortcuts } from '../../../../packages/protocol/src/navigation.ts';

export function useNavigationShortcuts(navigate: (destination: ShortcutAction) => Promise<void>, shortcuts?: NavigationShortcuts) {
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const destination = navigationShortcut(event, shortcuts);
      if (!destination || event.defaultPrevented || event.repeat || document.querySelector('[data-recording-shortcut=true]')) return;
      event.preventDefault();
      void navigate(destination).catch(() => undefined);
    };
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, [navigate, shortcuts]);
}
