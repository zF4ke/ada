import { useEffect } from 'react';
import { navigationShortcut, type ShortcutAction, type NavigationShortcuts } from '../../../../packages/protocol/src/navigation.ts';

export function useNavigationShortcuts(navigate: (destination: ShortcutAction) => Promise<void>, shortcuts?: NavigationShortcuts) {
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const destination = navigationShortcut(event, shortcuts);
      if (!destination || event.defaultPrevented || document.querySelector('[data-recording-shortcut=true]')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      void navigate(destination).catch(() => undefined);
    };
    window.addEventListener('keydown', keydown, true);
    return () => window.removeEventListener('keydown', keydown, true);
  }, [navigate, shortcuts]);
}
