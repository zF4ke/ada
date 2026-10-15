import { Component, useMemo, useState, type ReactNode } from 'react';
import { parseInteractiveDocument, type InteractiveDocument, type InteractiveNode, type InteractiveState } from '../../../../packages/protocol/src/interactive.ts';
import { evaluateInteractive } from '../../../../packages/protocol/src/interactive-expression.ts';
import { InteractiveChart } from './interactive-chart.tsx';
import { InteractiveControl, InteractiveSubmit } from './interactive-controls.tsx';
import './interactive-view.css';

function content(node: InteractiveNode, state: InteractiveState, update: (key: string, value: number | string | boolean) => void, disabled: boolean): ReactNode {
  const value = (input: Parameters<typeof evaluateInteractive>[0]) => evaluateInteractive(input, state);
  if (node.kind === 'text') return <p>{String(value(node.text))}</p>;
  if (node.kind === 'group') return <div className={`interactive-group interactive-${node.layout}`}>{node.children.map((child, index) => <InteractiveBoundary key={index} revision={JSON.stringify(state)}><InteractivePart node={child} state={state} update={update} disabled={disabled} /></InteractiveBoundary>)}</div>;
  if (node.kind === 'metric') {
    const result = value(node.value), formatted = typeof result === 'number' ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 2, ...(node.format === 'percent' ? { style: 'percent' as const } : {}) }).format(result) : String(result);
    return <div className="interactive-metric"><span>{node.label}</span><output>{formatted}{node.unit && <span> {node.unit}</span>}</output></div>;
  }
  if (node.kind === 'table') return <div className="interactive-table"><table><thead><tr>{node.columns.map((column, index) => <th key={index} scope="col">{column}</th>)}</tr></thead><tbody>{node.rows.map((row, index) => <tr key={index}>{row.map((cell, index) => <td key={index}>{String(value(cell))}</td>)}</tr>)}</tbody></table></div>;
  if (node.kind === 'chart') return <InteractiveChart node={node} state={state} />;
  if (node.kind === 'submit') return <InteractiveSubmit node={node} state={state} disabled={disabled} />;
  return <InteractiveControl node={node} state={state} update={update} disabled={disabled} />;
}
class InteractiveBoundary extends Component<{ children: ReactNode; revision: string }, { error?: string }> {
  state: { error?: string } = {};
  static getDerivedStateFromError(error: Error) { return { error: error.message }; }
  componentDidUpdate(previous: Readonly<{ children: ReactNode; revision: string }>) { if (previous.revision !== this.props.revision && this.state.error) this.setState({ error: undefined }); }
  render() { return this.state.error ? <p role="status" className="interactive-error">{this.state.error} Adjust the inputs to try again.</p> : this.props.children; }
}
export function InteractiveView({ document: raw, disabled = false }: { document: InteractiveDocument; disabled?: boolean }) {
  const document = useMemo(() => { try { return parseInteractiveDocument(raw); } catch { return null; } }, [raw]);
  if (!document) return <p role="status">This interactive reply could not be displayed. The written answer is still available.</p>;
  const text = JSON.stringify(document); let identity = 2166136261;
  for (let index = 0; index < text.length; index++) identity = Math.imul(identity ^ text.charCodeAt(index), 16777619);
  return <InteractiveContent key={identity} document={document} disabled={disabled} />;
}
function InteractiveContent({ document, disabled }: { document: InteractiveDocument; disabled: boolean }) {
  const [state, setState] = useState<InteractiveState>(() => structuredClone(document.state));
  const update = (key: string, value: number | string | boolean) => setState(previous => ({ ...previous, [key]: value }));
  return <section className="interactive-view" aria-label={document.title ?? 'Interactive reply'}>
    {document.title && <h3>{document.title}</h3>}
    {document.nodes.map((node, index) => <InteractiveBoundary key={index} revision={JSON.stringify(state)}><InteractivePart node={node} state={state} update={update} disabled={disabled} /></InteractiveBoundary>)}
  </section>;
}
function InteractivePart({ node, state, update, disabled }: { node: InteractiveNode; state: InteractiveState; update(key: string, value: number | string | boolean): void; disabled: boolean }) { return content(node, state, update, disabled); }
