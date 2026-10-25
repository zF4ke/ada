import { useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Icon, type IconName } from './components.tsx';
import { panelSpring } from './disclosure.tsx';
import './view-tabs.css';

export function ViewTabs<T extends string>({ label, value, options, onChange, className = '', filter = false, disabled = false }: {
  label: string; value: T; options: { id: T; label: string; description?: string; icon?: IconName; panel?: string; count?: number }[]; onChange(value: T): void; className?: string; filter?: boolean; disabled?: boolean;
}) {
  const reduced = useReducedMotion(), root = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState<{ left: number; top: number; width: number; height: number }>();
  useLayoutEffect(() => {
    const element = root.current;
    if (!element) return;
    const measure = () => {
      const button = element.querySelector<HTMLButtonElement>('button[aria-selected=true],button[aria-pressed=true]');
      if (!button?.offsetWidth || !button.offsetHeight) { setBounds(undefined); return; }
      if (button) setBounds(previous => {
        const next = { left: button.offsetLeft, top: button.offsetTop, width: button.offsetWidth, height: button.offsetHeight };
        return previous && Object.keys(next).every(key => next[key as keyof typeof next] === previous[key as keyof typeof next]) ? previous : next;
      });
    };
    measure(); const observer = new ResizeObserver(measure); observer.observe(element);
    for (const button of element.querySelectorAll('button')) observer.observe(button);
    return () => observer.disconnect();
  }, [value, options.map(item => `${item.id}/${item.label}/${item.count ?? ''}`).join('|')]);
  return <div ref={root} className={`view-tabs ${className}`} role={filter ? 'group' : 'tablist'} aria-label={label} onKeyDown={event => {
    if (disabled || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key) || !(event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')];
    const current = buttons.indexOf(event.target);
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + options.length) % options.length;
    onChange(options[index]!.id); buttons[index]?.focus({ preventScroll: true });
  }}>{bounds && <motion.span className="view-tab-selection" initial={false} animate={bounds} transition={reduced ? { duration: 0 } : panelSpring} aria-hidden="true" />}{options.map(item => <button key={item.id} type="button" disabled={disabled} role={filter ? undefined : 'tab'} aria-selected={filter ? undefined : value === item.id} aria-pressed={filter ? value === item.id : undefined} aria-controls={item.panel} aria-label={item.description} title={item.description} tabIndex={filter || value === item.id ? 0 : -1} onClick={() => onChange(item.id)}>
    {item.icon && <Icon name={item.icon} />}<span>{item.label}</span>{item.count !== undefined && <span className="view-tab-count">{item.count}</span>}
  </button>)}</div>;
}
