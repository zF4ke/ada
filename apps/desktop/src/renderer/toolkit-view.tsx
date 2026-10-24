import { useEffect, useRef, useState } from 'react';
import type { ToolkitApplication } from '../../../../packages/protocol/src/toolkit.ts';
import { InlineNotice } from './design-system/components.tsx';
import type { ApplicationBridge } from './toolkit.tsx';

export function ToolkitView({ application, busy, operation, run, bridge = window.ada }: { application: ToolkitApplication; busy: boolean; bridge?: ApplicationBridge; operation?: { id: string; status: string; result: unknown }; run(name: string, input: unknown, id: string, revision: number): Promise<void> }) {
  const frame = useRef<HTMLIFrameElement>(null), current = useRef({ application, busy, operation, run });
  current.current = { application, busy, operation, run };
  const [url, setUrl] = useState<string>(), [error, setError] = useState<string>(), [height, setHeight] = useState(320);
  const [ready, setReady] = useState(false);
  const send = (value: unknown) => frame.current?.contentWindow?.postMessage(value, '*');
  function state() {
    const { application, busy, operation } = current.current, style = getComputedStyle(document.documentElement);
    const theme = Object.fromEntries(['--font-ui', '--text-primary', '--text-body', '--text-muted', '--text-success', '--text-danger', '--focus-ring', '--surface-field', '--border-divider', '--control-hover', '--radius-control'].map(name => [name, style.getPropertyValue(name)]));
    send({ type: 'ada:state', protocol: 1, application: application.application, releaseId: application.releaseId, revision: application.revision, state: application.state, actions: application.actions, busy, operation, theme });
  }
  useEffect(() => {
    let alive = true, opened: string | undefined;
    void bridge.toolkitView(application.application, application.releaseId).then(value => {
      opened = value;
      if (alive) setUrl(value); else void bridge.closeToolkitView(value).catch(() => undefined);
    }).catch(() => { if (alive) setError('Could not open this app. Its data and actions are available below.'); });
    return () => { alive = false; if (opened) void bridge.closeToolkitView(opened).catch(() => undefined); };
  }, [application.application, application.releaseId]);
  useEffect(() => {
    const receive = (event: MessageEvent) => {
      if (!frame.current || event.source !== frame.current.contentWindow || !event.data || event.data.protocol !== 1) return;
      const message = event.data;
      if (message.type === 'ada:ready') { setReady(true); setError(undefined); state(); }
      else if (message.type === 'ada:resize' && Number.isFinite(message.height)) setHeight(Math.min(900, Math.max(180, Math.ceil(message.height))));
      else if (message.type === 'ada:action') {
        const { application, run } = current.current;
        let serialized: string | undefined;
        try { serialized = JSON.stringify(message); } catch { /* Cyclic messages are not application actions. */ }
        if (typeof message.id !== 'string' || !/^[a-f0-9-]{36}$/.test(message.id) || !application.actions.some(action => action.name === message.action) || message.revision !== application.revision || !serialized || serialized.length > 300000) {
          send({ type: 'ada:receipt', protocol: 1, id: message.id, error: 'The app changed or this action is invalid. Read the current state and try again.' }); return;
        }
        void run(message.action, message.input, message.id, message.revision).then(() => send({ type: 'ada:receipt', protocol: 1, id: message.id, queued: true }))
          .catch(error => send({ type: 'ada:receipt', protocol: 1, id: message.id, error: error instanceof Error ? error.message : 'Could not save that action.' }));
      }
    };
    window.addEventListener('message', receive); return () => window.removeEventListener('message', receive);
  }, []);
  useEffect(state, [application, busy, operation, url]);
  useEffect(() => { window.addEventListener('ada-theme-change', state); return () => window.removeEventListener('ada-theme-change', state); }, []);
  useEffect(() => {
    if (!url || ready) return;
    const timer = setTimeout(() => setError('This app did not finish opening. Its data and actions are available below.'), 10000);
    return () => clearTimeout(timer);
  }, [url, ready]);
  return <div className="toolkit-view">
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {!url && !error && <p className="toolkit-muted" role="status">Opening app…</p>}
    {url && <iframe ref={frame} title={application.name} src={url} sandbox="allow-scripts" referrerPolicy="no-referrer" style={{ height }} onLoad={state} />}
  </div>;
}
