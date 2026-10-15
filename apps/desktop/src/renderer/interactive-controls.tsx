import { useId, useState } from 'react';
import type { InteractiveNode, InteractiveState } from '../../../../packages/protocol/src/interactive.ts';
import { TextButton } from './design-system/components.tsx';

type Control = Extract<InteractiveNode, { key: string }>;
export function InteractiveControl({ node, state, update, disabled }: { node: Control; state: InteractiveState; update(key: string, value: number | string | boolean): void; disabled?: boolean }) {
  const id = useId();
  if (node.kind === 'toggle') return <label className="interactive-toggle" htmlFor={id}><input id={id} type="checkbox" role="switch" className="ui-switch" disabled={disabled} checked={Boolean(state[node.key])} onChange={event => update(node.key, event.target.checked)} />{node.label}</label>;
  return <div className="interactive-control"><div className="interactive-control-label"><label htmlFor={id}>{node.label}</label>{node.kind === 'slider' && <output htmlFor={id}>{String(state[node.key])}</output>}</div>
    {node.kind === 'select' ? <select id={id} disabled={disabled} value={String(state[node.key])} onChange={event => update(node.key, event.target.value)}>{node.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}</select>
      : <input id={id} disabled={disabled} type={node.kind === 'slider' ? 'range' : 'number'} min={node.min} max={node.max} step={node.step} value={Number(state[node.key])} onChange={event => { const value = event.target.valueAsNumber; if (Number.isFinite(value)) update(node.key, Math.max(node.min, Math.min(node.max, value))); }} />}
  </div>;
}
export function InteractiveSubmit({ node, state, disabled }: { node: Extract<InteractiveNode, { kind: 'submit' }>; state: InteractiveState; disabled?: boolean }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  async function submit() {
    setBusy(true); setError(undefined);
    try { await window.ada.submit([node.prompt, ...node.fields.map(key => `${key}: ${String(state[key])}`)].join('\n')); }
    catch { setError('Could not send. Your selections are still here.'); }
    finally { setBusy(false); }
  }
  return <div><TextButton disabled={disabled || busy} aria-busy={busy} onClick={() => void submit()}>{node.label}</TextButton>{error && <p role="alert">{error}</p>}</div>;
}
