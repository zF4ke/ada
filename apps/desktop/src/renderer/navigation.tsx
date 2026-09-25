import { useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Icon, type IconName } from './design-system/components.tsx';
import { panelSpring } from './design-system/disclosure.tsx';
import './navigation.css';

export type Destination = 'conversation' | 'tasks' | 'costs';
const destinations: { id: Destination; label: string; icon: IconName }[] = [
  { id: 'conversation', label: 'Conversation', icon: 'conversation' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks' },
  { id: 'costs', label: 'Costs', icon: 'costs' },
];
export function Navigation({ selected, onSelect }: { selected: Destination; onSelect(value: Destination): void }) {
  const reduced = useReducedMotion();
  const nav = useRef<HTMLElement>(null);
  const [indicator, setIndicator] = useState({ x: 3, width: 0 });
  useLayoutEffect(() => {
    const element = nav.current!;
    const measure = () => {
      const active = element.querySelector<HTMLButtonElement>('[aria-current]')!;
      setIndicator({ x: active.offsetLeft, width: active.offsetWidth });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    for (const button of element.querySelectorAll('button')) observer.observe(button);
    measure();
    return () => observer.disconnect();
  }, [selected]);
  return <nav ref={nav} className="view-navigation" aria-label="Views">
    <motion.span aria-hidden="true" className="navigation-highlight" initial={false} animate={indicator} transition={reduced ? { duration: 0 } : panelSpring} />
    {destinations.map(item => <button key={item.id} type="button" title={item.label} aria-label={item.label}
    aria-current={selected === item.id ? 'page' : undefined} onClick={() => onSelect(item.id)}>
    <Icon name={item.icon} /><span className="navigation-label">{item.label}</span>
  </button>)}</nav>;
}
