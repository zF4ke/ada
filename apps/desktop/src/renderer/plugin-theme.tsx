import { useEffect, type ReactNode } from 'react';
import { themeTokenNames, validateTheme, type ThemeBridge, type ThemeState } from '../../../../packages/protocol/src/theme.ts';

declare global { interface Window { adaTheme?: ThemeBridge } }

function applyTheme(state: ThemeState) {
  const root = document.documentElement;
  for (const name of themeTokenNames) root.style.removeProperty(name);
  root.style.removeProperty('color-scheme');
  delete root.dataset.pluginTheme;
  delete root.dataset.themeAppearance;
  if (!state.theme) { window.dispatchEvent(new Event('ada-theme-change')); return; }
  try {
    const theme = validateTheme(state.theme);
    for (const [name, value] of Object.entries(theme.tokens)) root.style.setProperty(name, value);
    root.style.colorScheme = theme.appearance;
    root.dataset.pluginTheme = `${state.selection?.package.id}/${theme.id}`;
    root.dataset.themeAppearance = theme.appearance;
  } catch { /* Invalid palette data leaves the complete default theme in place. */ }
  window.dispatchEvent(new Event('ada-theme-change'));
}

/** All renderer windows use the same local theme, including pinned tools and file readers. */
export function PluginThemeProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const bridge = window.adaTheme;
    if (!bridge) return;
    let current = true, received = false;
    const unsubscribe = bridge.subscribe(state => { received = true; if (current) applyTheme(state); });
    void bridge.current().then(state => { if (current && !received) applyTheme(state); }, () => { /* Keep the default appearance if theme IPC is unavailable. */ });
    return () => { current = false; unsubscribe(); };
  }, []);
  return children;
}
