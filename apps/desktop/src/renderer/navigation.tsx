import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import type { NavigationBridge, NavigationState } from '../../../../packages/protocol/src/navigation.ts';
import { Icon, type IconName } from './design-system/components.tsx';
import { panelSpring } from './design-system/disclosure.tsx';
import './navigation.css';
import { useNavigationShortcuts } from './use-navigation-shortcuts.ts';
import { navigationBinding } from '../../../../packages/protocol/src/navigation.ts';

declare global { interface Window { adaNavigation: NavigationBridge } }
const entries: { id: NavigationState['destination']; label: string; icon: IconName }[] = [
  { id: 'conversation', label: 'Conversation', icon: 'conversation' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks' },
  { id: 'toolkit', label: 'Apps', icon: 'group' },
  { id: 'memory', label: 'Memory', icon: 'connections' },
  { id: 'devices', label: 'Devices', icon: 'devices' },
  { id: 'costs', label: 'Costs', icon: 'costs' },
  { id: 'recovery', label: 'Recovery', icon: 'checkpoint' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

export function NavigationRail() {
  const [state, setState] = useState<NavigationState>({ destination: 'conversation', revision: -1, openTasks: 0 });
  useNavigationShortcuts(window.adaNavigation.shortcut, state.shortcuts);
  const reduced = useReducedMotion();
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    const receive = (next: NavigationState) => { if (alive) setState(current => next.revision >= current.revision ? next : current); };
    const unsubscribe = window.adaNavigation.subscribe(receive);
    void window.adaNavigation.state().then(receive).catch(() => setError(true));
    return () => { alive = false; unsubscribe(); };
  }, []);
  const selected = entries.findIndex(item => item.id === state.destination);
  return <nav className="navigation-rail" aria-label="Views" onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); void window.adaNavigation.focusMain(); }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const buttons = [...event.currentTarget.querySelectorAll('button')];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : entries.length - 1)) % entries.length;
      buttons[next]?.focus();
    }
  }}>
    <motion.span className="rail-selection" aria-hidden="true" initial={false} animate={{ y: selected * 50 }} transition={reduced ? { duration: 0 } : panelSpring} />
    {entries.map(item => <motion.button type="button" key={item.id} title={`${item.label}${navigationBinding(item.id, state.shortcuts) ? `, ${navigationBinding(item.id, state.shortcuts)}` : ''}${item.id === 'tasks' && state.openTasks ? `, ${state.openTasks} open` : ''}`} aria-keyshortcuts={navigationBinding(item.id, state.shortcuts)?.replace('Ctrl+', 'Control+') ?? undefined}
      aria-label={item.label} aria-description={item.id === 'tasks' && state.openTasks ? `${state.openTasks} open` : item.id === 'recovery' && state.updates ? `${state.updates} updates available` : undefined} aria-current={state.destination === item.id ? 'page' : undefined}
      onClick={() => {
        setError(false); void window.adaNavigation.select(item.id).catch(() => setError(true));
      }}><Icon name={item.icon} />{item.id === 'tasks' && state.openTasks > 0 && <span className="rail-task-count" aria-hidden="true">{state.openTasks > 99 ? '99+' : state.openTasks}</span>}{item.id === 'recovery' && Boolean(state.updates) && <span className="rail-task-count" aria-hidden="true">{state.updates! > 99 ? '99+' : state.updates}</span>}</motion.button>)}
    {error && <span className="sr-only" role="alert">Could not switch views. Try again.</span>}
  </nav>;
}
