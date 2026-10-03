import { useLayoutEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Icon } from './design-system/components.tsx';
import { panelSpring } from './design-system/disclosure.tsx';

export type ModelPanelView = 'models' | 'settings';

export function ModelPanelTabs({ view, change, busy, refresh }: { view: ModelPanelView; change(view: ModelPanelView): void; busy: boolean; refresh(): void }) {
  const reduced = useReducedMotion();
  const navigation = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ x: number; y: number; width: number; height: number }>();
  useLayoutEffect(() => {
    const header = navigation.current;
    const tab = header?.querySelector<HTMLButtonElement>(`#model-tab-${view}`);
    if (!header || !tab) return;
    const measure = () => setSelection({ x: tab.offsetLeft, y: tab.offsetTop, width: tab.offsetWidth, height: tab.offsetHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(header); observer.observe(tab); measure();
    return () => observer.disconnect();
  }, [view]);
  return <div className="model-panel-navigation"><div ref={navigation} className="model-panel-tabs" role="tablist" aria-label="Model panel" onKeyDown={event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    if (!(event.target instanceof HTMLElement) || event.target.getAttribute('role') !== 'tab') return;
    event.preventDefault();
    const next = event.key === 'Home' ? 'models' : event.key === 'End' ? 'settings' : view === 'models' ? 'settings' : 'models';
    change(next); event.currentTarget.querySelector<HTMLButtonElement>(`#model-tab-${next}`)?.focus();
  }}>
    {selection && <motion.span initial={false} className="model-tab-selection" aria-hidden="true" animate={selection} transition={reduced ? { duration: 0 } : panelSpring} />}
    {(['models', 'settings'] as const).map(tab => <button key={tab} id={`model-tab-${tab}`} role="tab" aria-controls={`model-panel-${tab}`}
      aria-selected={view === tab} tabIndex={view === tab ? 0 : -1} onClick={() => change(tab)}>
      {tab === 'models' ? 'Models' : 'Settings'}
    </button>)}
    </div>
    <button className="text-button model-refresh" aria-label="Refresh model information" disabled={busy} onClick={refresh}><Icon name="refresh" /></button>
  </div>;
}
