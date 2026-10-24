import type { PluginRef, PluginTheme } from './plugins.ts';

export type ThemeSelection = { package: PluginRef; themeId: string };
export type ThemeState = { selection: ThemeSelection | null; theme: PluginTheme | null; error?: string };
export type ThemeBridge = { current(): Promise<ThemeState>; subscribe(listener: (state: ThemeState) => void): () => void };

const tokens = new Set([
  '--text-primary', '--text-body', '--text-muted', '--text-placeholder', '--text-warning', '--text-danger', '--text-success',
  '--text-dreaming', '--surface-dreaming', '--border-dreaming', '--text-action', '--text-link', '--focus-ring', '--caret',
  '--surface-opaque', '--surface-glass', '--surface-composer', '--surface-row', '--surface-row-hover', '--surface-ada-message',
  '--surface-panel', '--surface-section', '--surface-menu', '--border-section', '--border-menu', '--surface-field',
  '--selection-fill', '--selection-border', '--border-divider', '--scroll-thumb', '--scroll-thumb-composer',
  '--control-foreground', '--control-hover', '--control-hover-foreground', '--control-disabled', '--control-disabled-foreground',
  '--control-disabled-border', '--action-fill', '--action-hover', '--action-border',
]);

/** Theme data changes palette tokens. Structural changes use a checked renderer contribution or source patch. */
export function validateTheme(theme: PluginTheme): PluginTheme {
  if (!theme || typeof theme.id !== 'string' || !theme.id || theme.id.length > 100 || typeof theme.name !== 'string' || !theme.name || theme.name.length > 120 ||
    !['dark', 'light'].includes(theme.appearance) || !theme.tokens || typeof theme.tokens !== 'object' || Array.isArray(theme.tokens) || Object.keys(theme.tokens).length > tokens.size) throw new Error('This theme is invalid.');
  const checked: Record<string, string> = {};
  for (const [name, value] of Object.entries(theme.tokens)) {
    if (!tokens.has(name) || typeof value !== 'string' || !/^#(?:[a-f0-9]{3}|[a-f0-9]{4}|[a-f0-9]{6}|[a-f0-9]{8})$/i.test(value)) throw new Error(`Theme token ${name} must be an allowed palette color.`);
    checked[name] = value;
  }
  if (theme.assets?.length) throw new Error('Palette themes cannot load external artwork. Use a view or source patch for artwork.');
  return { id: theme.id, name: theme.name, appearance: theme.appearance, tokens: checked };
}

export const themeTokenNames = [...tokens];
