import { useEffect, useRef, useState } from 'react';
import type { PluginBinding, PluginInstalled, PluginView } from '../../../../packages/protocol/src/plugins.ts';
import { InlineNotice, TextButton } from './design-system/components.tsx';
import { runPluginAction, type PluginHost } from './plugin-library-state.ts';

type Document = { url: string; title: string; actions: string[] };

export function PluginSandboxView({ item, view, binding, host, hostId }: { item: PluginInstalled; view: PluginView; binding: PluginBinding; host: PluginHost; hostId: string }) {
  const frame = useRef<HTMLIFrameElement>(null), active = useRef(false);
  const initialize = useRef<() => void>(() => {});
  const [document, setDocument] = useState<Document>(), [error, setError] = useState<string>(), [retry, setRetry] = useState(0), [ready, setReady] = useState(false), [height, setHeight] = useState(280);
  const send = (value: unknown) => frame.current?.contentWindow?.postMessage(value, '*');
  useEffect(() => {
    let current = true, opened: string | undefined;
    setDocument(undefined); setError(undefined); setReady(false);
    void window.ada.pluginView(binding, view.id, host, hostId).then(value => {
      opened = value.url;
      if (current) setDocument(value); else void window.ada.closePluginView(value.url).catch(() => undefined);
    }, failure => { if (current) setError(failure instanceof Error ? failure.message : 'Could not open this plugin view.'); });
    return () => { current = false; if (opened) void window.ada.closePluginView(opened).catch(() => undefined); };
  }, [item.reference.digest, view.id, binding.generation, host, hostId, retry]);
  useEffect(() => {
    let current = true;
    const state = () => {
      if (!current) return;
      const computed = getComputedStyle(window.document.documentElement);
      const theme = Object.fromEntries(['--font-ui', '--text-primary', '--text-body', '--text-muted', '--text-success', '--text-danger', '--text-link', '--focus-ring', '--surface-panel', '--surface-field', '--border-divider', '--control-hover', '--radius-control'].map(name => [name, computed.getPropertyValue(name)]));
      send({ type: 'ada:plugin-state', protocol: 1, package: item.reference, viewId: view.id, generation: binding.generation, actions: view.actions, theme, busy: active.current });
    };
    const receive = (event: MessageEvent) => {
      if (event.source !== frame.current?.contentWindow || !event.data || event.data.protocol !== 1 || event.data.viewId !== view.id || event.data.packageId !== item.reference.id || event.data.digest !== item.reference.digest) return;
      const message = event.data;
      if (message.type === 'ada:plugin-ready') { setReady(true); setError(undefined); state(); return; }
      if (message.type === 'ada:plugin-resize') { if (Number.isFinite(message.height)) setHeight(Math.min(900, Math.max(120, Math.ceil(message.height)))); return; }
      if (message.type !== 'ada:plugin-action') return;
      const receipt = (value: Record<string, unknown>) => { if (current) send({ type: 'ada:plugin-receipt', protocol: 1, viewId: view.id, id: message.id, ...value }); };
      let serialized: string | undefined;
      try { serialized = JSON.stringify(message); } catch { /* Structured-clone data still needs an explicit JSON size bound. */ }
      const action = item.manifest.contributes.actions?.find(action => action.id === message.action);
      if (!document?.actions.includes(message.action) || !view.actions.includes(message.action) || !action || typeof message.id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(message.id) ||
        message.generation !== binding.generation || !message.arguments || typeof message.arguments !== 'object' || Array.isArray(message.arguments) || !serialized || new TextEncoder().encode(serialized).byteLength > 64000 ||
        message.expectedStateRevision !== undefined && (!Number.isSafeInteger(message.expectedStateRevision) || message.expectedStateRevision < 0)) { receipt({ error: 'The plugin action or view revision is invalid.' }); return; }
      if (action.effect !== 'read' && !navigator.userActivation.isActive) { receipt({ error: 'Use the action control in this view to make a change.' }); return; }
      if (active.current) { receipt({ error: 'Wait for the current view action to finish.' }); return; }
      active.current = true; state();
      void runPluginAction(binding, message.action, message.arguments, message.expectedStateRevision, host, hostId, message.id).then(async value => {
        if (!current) return;
        if (action.purpose === 'connect' && value && typeof value === 'object' && 'url' in value && typeof value.url === 'string') await window.ada.openPluginLink(binding, value.url, host, hostId);
        receipt({ value });
      }).catch(failure => receipt({ error: failure instanceof Error ? failure.message : 'The plugin action failed.' })).finally(() => { if (current) { active.current = false; state(); } });
    };
    initialize.current = () => { send({ type: 'ada:plugin-init', protocol: 1, package: item.reference, viewId: view.id, generation: binding.generation }); state(); };
    window.addEventListener('message', receive); window.addEventListener('ada-theme-change', state);
    return () => { current = false; active.current = false; initialize.current = () => {}; window.removeEventListener('message', receive); window.removeEventListener('ada-theme-change', state); };
  }, [document, item.reference.digest, view.id, binding.generation, binding.grantRevision, binding.releaseDigest, host, hostId]);
  useEffect(() => { if (!document || ready) return; const timer = setTimeout(() => setError('The plugin view did not finish opening.'), 10000); return () => clearTimeout(timer); }, [document, ready]);
  return <section className="plugin-sandbox" aria-label={view.title}>
    {error && <InlineNotice tone="danger">{error}<TextButton onClick={() => setRetry(value => value + 1)}>Retry view</TextButton></InlineNotice>}
    {!ready && !error && <p role="status">Opening {view.title}…</p>}
    {document && <iframe ref={frame} title={document.title} src={document.url} sandbox="allow-scripts" referrerPolicy="no-referrer" onLoad={() => initialize.current()} style={{ height }} />}
  </section>;
}
