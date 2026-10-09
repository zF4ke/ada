import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ConversationContext } from '../../../../packages/protocol/src/conversation-context.ts';
import { onModelSettingsChanged } from './model-settings-events.ts';
import './context-indicator.css';

const number = (value: number) => value.toLocaleString();

export function ContextIndicator({ revision, connected, epoch, onOpenChange }: { revision: string; connected: boolean; epoch: number; onOpenChange(open: boolean): void }) {
  const [value, setValue] = useState<ConversationContext>(), [error, setError] = useState(false), [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  useEffect(() => { onOpenChange(open); }, [open]);
  useEffect(() => {
    if (!connected) { setValue(undefined); return; }
    let alive = true, revision = 0;
    const read = async () => {
      const current = ++revision;
      try { const next = await window.ada.conversationContext(); if (alive && revision === current) { setValue(next); setError(false); } }
      catch { if (alive && revision === current) setError(true); }
    };
    const unsubscribe = onModelSettingsChanged(() => { setValue(undefined); void read(); });
    void read();
    return () => { alive = false; unsubscribe(); };
  }, [revision, connected, epoch]);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node) && !detail.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const request = value?.request;
  const fraction = value?.contextTokens && request ? Math.min(1, request.inputTokens / value.contextTokens) : 0;
  const label = value?.contextTokens && request ? `${Math.round(fraction * 100)}% context used${request.counting === 'estimated' ? ', estimated' : ''}` : 'Context usage';
  return <div ref={root} className="context-indicator" onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <button ref={trigger} type="button" className="icon-button context-trigger" aria-label={label} title={label} aria-expanded={open}
      aria-controls="conversation-context" onClick={() => setOpen(current => !current)}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle className="context-track" cx="12" cy="12" r="8" />
        <circle className="context-fill" cx="12" cy="12" r="8" pathLength="100" strokeDasharray={`${fraction * 100} 100`} /></svg>
    </button>
    {open && root.current?.closest('.compose-area') && createPortal(<div ref={detail} id="conversation-context" className="context-detail" role="region" aria-label="Conversation context"
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setOpen(false); trigger.current?.focus(); } }}>
      <strong>{request?.status === 'prepared' ? 'Prepared request' : request?.status === 'active' ? 'Current request' : 'Last request'}</strong>
      {error ? <p role="alert">Context usage is unavailable.</p> : !value ? <p role="status">{connected ? 'Loading context…' : 'Connect to see context usage.'}</p> : <>
        <dl><div><dt>Input{request?.counting === 'estimated' ? ', estimated' : ''}</dt><dd>{request ? number(request.inputTokens) + ' tokens' : 'No request yet'}</dd></div>
          <div><dt>Loaded context</dt><dd>{value.contextTokens === null ? 'Unknown' : number(value.contextTokens) + ' tokens'}</dd></div>
          <div><dt>Output reserve</dt><dd>{number(value.outputReserve) + ' tokens'}</dd></div>
          {value.inputBudget !== null && <div><dt>Input budget</dt><dd>{number(value.inputBudget) + ' tokens'}</dd></div>}</dl>
        {request && <p>{request.historySources} earlier sources{request.followUpSources ? ` and ${request.followUpSources} follow-ups` : ''} included. {request.omitted ? 'Some optional context was omitted to fit.' : ''}</p>}
        <p>Each reply starts with up to 12 recent sources and relevant memory. Ada can look up older messages. The full archive stays saved.</p>
        {request?.counting === 'estimated' && <p className="context-footnote">Estimated from the serialized request. Provider counts replace it when available.</p>}
      </>}
    </div>, root.current.closest('.compose-area')!)}
  </div>;
}
