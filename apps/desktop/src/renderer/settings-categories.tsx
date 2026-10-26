import { Icon, type IconName } from './design-system/components.tsx';
import { motion, useReducedMotion } from 'motion/react';
import { panelSpring } from './design-system/disclosure.tsx';
import { useEffect, useRef, useState } from 'react';
export const settingsCategories = ['general', 'display', 'memory', 'models', 'connectors', 'plugins', 'sound'] as const;
export type SettingsCategory = typeof settingsCategories[number];
const names: Record<SettingsCategory, string> = { connectors: 'AI providers', plugins: 'Plugins', models: 'Local models', memory: 'Memory', general: 'General', display: 'Display', sound: 'Sound' };
const icons: Record<SettingsCategory, IconName> = { connectors: 'connections', plugins: 'puzzle', models: 'model', memory: 'spark', general: 'settings', display: 'screen', sound: 'volume' };
export function SettingsCategories({ category, change }: { category: SettingsCategory; change(category: SettingsCategory): void }) {
  const reduced = useReducedMotion();
  const container = useRef<HTMLDivElement>(null);
  const [vertical, setVertical] = useState(() => matchMedia('(min-width: 680px)').matches);
  useEffect(() => { const element = container.current!, update = () => setVertical(getComputedStyle(element).gridTemplateColumns.split(' ').length === 1); const observer = new ResizeObserver(update); observer.observe(element); update(); return () => observer.disconnect(); }, []);
  return <div ref={container} className="settings-categories" role="tablist" aria-label="Settings categories" aria-orientation={vertical ? 'vertical' : 'horizontal'} onKeyDown={event => {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key) || !(event.target instanceof HTMLElement) || event.target.getAttribute('role') !== 'tab') return;
    event.preventDefault();
    const target = event.target;
    const index = settingsCategories.findIndex(item => `settings-tab-${item}` === target.id);
    const columns = getComputedStyle(event.currentTarget).gridTemplateColumns.split(' ').length;
    const step = event.key === 'ArrowDown' ? columns : event.key === 'ArrowUp' ? -columns : event.key === 'ArrowRight' ? 1 : -1;
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? settingsCategories.length - 1 : (index + step + settingsCategories.length) % settingsCategories.length;
    change(settingsCategories[next]!);
    event.currentTarget.querySelector<HTMLButtonElement>(`#settings-tab-${settingsCategories[next]}`)?.focus();
  }}>{settingsCategories.map(item => <button key={item} id={`settings-tab-${item}`} type="button" role="tab" aria-controls={`settings-${item}`} aria-selected={category === item} tabIndex={category === item ? 0 : -1} onClick={() => change(item)}>{category === item && <motion.span className="settings-category-selection" layoutId="settings-category-selection" initial={false} transition={reduced ? { duration: 0 } : panelSpring} aria-hidden="true" />}<Icon name={icons[item]} /><span>{names[item]}</span></button>)}</div>;
}
