export const destinations = ['conversation', 'tasks', 'toolkit', 'memory', 'devices', 'costs', 'recovery', 'settings'] as const;
export type Destination = typeof destinations[number];
export const shortcutActions = [...destinations, 'share', 'pin', 'expand', 'dismiss'] as const;
export type ShortcutAction = typeof shortcutActions[number];
export type NavigationShortcuts = Partial<Record<ShortcutAction, string | null>>;
const actionDefaults = { share: 'Ctrl+Shift+S', pin: 'Ctrl+Shift+P', expand: 'Ctrl+Shift+E', dismiss: 'Ctrl+Shift+D' };
export const shortcutLabels = { share: 'Screen sharing', pin: 'Pin window', expand: 'Expand window', dismiss: 'Dismiss messages or tasks' };
export const navigationLabels: Record<Destination, string> = { conversation: 'Conversation', tasks: 'Tasks', toolkit: 'Apps', memory: 'Memory', devices: 'Devices', costs: 'Costs', recovery: 'Recovery', settings: 'Settings' };
export function navigationBinding(destination: ShortcutAction, shortcuts: NavigationShortcuts = {}) {
  return shortcuts[destination] === undefined ? destinations.includes(destination as Destination) ? `Ctrl+${destinations.indexOf(destination as Destination) + 1}` : actionDefaults[destination as keyof typeof actionDefaults] : shortcuts[destination];
}
export function keyboardBinding(event: { key: string; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }): string | undefined {
  if (event.metaKey || !event.ctrlKey && !event.altKey || !/^(?:[a-z0-9]|F(?:[1-9]|1[0-2]))$/i.test(event.key)) return;
  return `${event.ctrlKey ? 'Ctrl+' : ''}${event.altKey ? 'Alt+' : ''}${event.shiftKey ? 'Shift+' : ''}${event.key.toUpperCase()}`;
}
export function parseNavigationShortcuts(value: unknown): NavigationShortcuts {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid navigation shortcuts.');
  const shortcuts = value as NavigationShortcuts;
  if (Object.entries(shortcuts).some(([key, binding]) => !shortcutActions.includes(key as ShortcutAction) || binding !== null && (typeof binding !== 'string' || !/^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(binding) || !/^(Ctrl|Alt)\+/.test(binding)))) throw new Error('Use Ctrl or Alt with a letter, number or F key.');
  const bindings = shortcutActions.map(destination => navigationBinding(destination, shortcuts)).filter(value => value !== null);
  if (new Set(bindings).size !== bindings.length) throw new Error('Each action needs a different shortcut.');
  return { ...shortcuts };
}
export function navigationShortcut(event: Parameters<typeof keyboardBinding>[0], shortcuts: NavigationShortcuts = {}): ShortcutAction | undefined {
  const binding = keyboardBinding(event);
  return binding ? shortcutActions.find(destination => navigationBinding(destination, shortcuts) === binding) : undefined;
}
export type NavigationState = { destination: Destination; revision: number; openTasks: number; updates?: number; shortcuts?: NavigationShortcuts };
export type NavigationBridge = {
  state(): Promise<NavigationState>;
  select(destination: Destination): Promise<void>;
  focusMain(): Promise<void>;
  shortcut(action: ShortcutAction): Promise<void>;
  subscribe(listener: (state: NavigationState) => void): () => void;
};
