import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Application, type ApplicationBridge } from './toolkit.tsx';
import type { ToolkitApplication } from '../../../../packages/protocol/src/toolkit.ts';
import type { DesktopState } from '../../../../packages/protocol/src/index.ts';
import { IconButton, InlineNotice } from './design-system/components.tsx';
import './pinned.css';

type PinnedState = { application: ToolkitApplication | null; state: DesktopState };
declare global { interface Window { adaPanel: ApplicationBridge & {
  state(): Promise<PinnedState>; close(): Promise<void>; setAlwaysOnTop(value: boolean): Promise<void>;
  subscribe(listener: () => void): () => void;
} } }

export function PinnedApplication() {
  const [value, setValue] = useState<PinnedState>(), [error, setError] = useState<string>(), [top, setTop] = useState(false);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    let alive = true, requested = 0;
    const refresh = () => {
      const version = ++requested;
      void window.adaPanel.state().then(next => { if (alive && requested === version) { setValue(next); setError(undefined); } })
        .catch(() => { if (alive && requested === version) setError('Could not update this app.'); });
    };
    const unsubscribe = window.adaPanel.subscribe(refresh); refresh(); close.current?.focus();
    return () => { alive = false; unsubscribe(); };
  }, []);
  return <main className="workspace pinned-workspace">
    <header className="pinned-header"><h1>{value?.application?.name ?? 'App'}</h1><div className="pinned-controls">
      <IconButton icon="pin" label="Keep on top" aria-pressed={top} onClick={() => { void window.adaPanel.setAlwaysOnTop(!top).then(() => setTop(!top)).catch(() => setError('Could not change the window setting.')); }} />
      <IconButton ref={close} icon="close" label="Close app window" onClick={() => void window.adaPanel.close()} />
    </div></header>
    <div className="pinned-scroll toolkit-content">
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      {!value && !error && <p role="status" className="toolkit-muted">Opening app…</p>}
      {value && !value.application && <p className="toolkit-muted">This app is no longer available.</p>}
      {value?.state.connection === 'disconnected' && <InlineNotice>Reconnecting…</InlineNotice>}
      {value?.application && <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 38 }}>
        <Application key={value.application.application} application={value.application} state={value.state} bridge={window.adaPanel} floating />
      </motion.div>}
    </div>
  </main>;
}
