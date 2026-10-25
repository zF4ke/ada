import { useId } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Icon, type IconName } from './components.tsx';
import { panelSpring } from './disclosure.tsx';
import './view-tabs.css';

export function ViewTabs<T extends string>({ label, value, options, onChange, className = '', filter = false }: {
  label: string; value: T; options: { id: T; label: string; icon?: IconName; panel?: string; count?: number }[]; onChange(value: T): void; className?: string; filter?: boolean;
}) {
  const selection = useId(), reduced = useReducedMotion();
  return <div className={`view-tabs ${className}`} role={filter ? 'group' : 'tablist'} aria-label={label} onKeyDown={event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !(event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const current = buttons.indexOf(event.target);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
    onChange(options[index]!.id); buttons[index]?.focus();
  }}>{options.map(item => <button key={item.id} type="button" role={filter ? undefined : 'tab'} aria-selected={filter ? undefined : value === item.id} aria-pressed={filter ? value === item.id : undefined} aria-controls={item.panel} tabIndex={filter || value === item.id ? 0 : -1} onClick={() => onChange(item.id)}>
    {value === item.id && <motion.span className="view-tab-selection" layoutId={selection} initial={false} transition={reduced ? { duration: 0 } : panelSpring} aria-hidden="true" />}
    {item.icon && <Icon name={item.icon} />}<span>{item.label}</span>{item.count !== undefined && <span className="view-tab-count">{item.count}</span>}
  </button>)}</div>;
}
