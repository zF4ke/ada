import { Icon, type IconName } from './design-system/components.tsx';
export const settingsCategories = ['connectors', 'plugins', 'models', 'memory', 'general', 'sound'] as const;
export type SettingsCategory = typeof settingsCategories[number];
const names: Record<SettingsCategory, string> = { connectors: 'Connections', plugins: 'Plugins', models: 'Local models', memory: 'Memory', general: 'General', sound: 'Sound' };
const icons: Record<SettingsCategory, IconName> = { connectors: 'connections', plugins: 'puzzle', models: 'model', memory: 'spark', general: 'settings', sound: 'volume' };
export function SettingsCategories({ category, change }: { category: SettingsCategory; change(category: SettingsCategory): void }) {
  return <div className="settings-categories" role="tablist" aria-label="Settings categories" onKeyDown={event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !(event.target instanceof HTMLElement) || event.target.getAttribute('role') !== 'tab') return;
    event.preventDefault();
    const index = settingsCategories.indexOf(category);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? settingsCategories.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + settingsCategories.length) % settingsCategories.length;
    change(settingsCategories[next]!);
    event.currentTarget.querySelector<HTMLButtonElement>(`#settings-tab-${settingsCategories[next]}`)?.focus();
  }}>{settingsCategories.map(item => <button key={item} id={`settings-tab-${item}`} type="button" role="tab" aria-controls={`settings-${item}`} aria-selected={category === item} tabIndex={category === item ? 0 : -1} onClick={() => change(item)}><Icon name={icons[item]} />{names[item]}</button>)}</div>;
}
