import type { InteractiveNode, InteractiveState } from '../../../../packages/protocol/src/interactive.ts';
import { evaluateInteractive } from '../../../../packages/protocol/src/interactive-expression.ts';
import { useEffect, useRef, useState } from 'react';

export function InteractiveChart({ node, state }: { node: Extract<InteractiveNode, { kind: 'chart' }>; state: InteractiveState }) {
  const figure = useRef<HTMLElement>(null), [width, setWidth] = useState(640);
  useEffect(() => {
    const element = figure.current!;
    const observer = new ResizeObserver(entries => { const size = entries[0]?.contentRect.width; if (size) setWidth(Math.max(180, size)); });
    observer.observe(element); return () => observer.disconnect();
  }, []);
  const points = node.points.map(point => ({ label: point.label, value: evaluateInteractive(point.value, state) }));
  if (points.some(point => typeof point.value !== 'number')) throw Error('Chart values must be numeric.');
  const values = points.map(point => Number(point.value)), maximum = Math.max(0, ...values), minimum = Math.min(0, ...values), span = maximum - minimum || 1;
  const height = 220, top = 12, bottom = height - 38;
  const x = (index: number) => 28 + index * (width - 56) / Math.max(1, points.length - 1);
  const y = (value: number) => top + (maximum - value) / span * (bottom - top);
  return <figure ref={figure} className="interactive-chart">
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${node.variant === 'bar' ? 'Bar' : 'Line'} chart: ${points.map(point => `${point.label} ${point.value}`).join(', ')}`}>
      <line className="interactive-chart-axis" x1="8" y1={y(0)} x2={width - 8} y2={y(0)} />
      {node.variant === 'line' && <polyline className="interactive-chart-line" points={values.map((value, index) => `${x(index)},${y(value)}`).join(' ')} />}
      {points.map((point, index) => <g key={index}>
        {node.variant === 'bar' ? <rect className="interactive-chart-bar" x={index * width / points.length + 8} width={Math.max(2, width / points.length - 16)} y={Math.min(y(Number(point.value)), y(0))} height={Math.max(1, Math.abs(y(Number(point.value)) - y(0)))} rx="3" />
          : <circle className="interactive-chart-dot" cx={x(index)} cy={y(Number(point.value))} r="4" />}
        {points.length <= 12 && <text x={node.variant === 'bar' ? (index + .5) * width / points.length : x(index)} y={height - 10} textAnchor="middle">{point.label.length > 18 ? point.label.slice(0, 16) + '…' : point.label}</text>}
        <title>{point.label}: {String(point.value)}</title>
      </g>)}
    </svg>
    <div className="sr-only"><table><caption>Chart values</caption><tbody>{points.map((point, index) => <tr key={index}><th scope="row">{point.label}</th><td>{String(point.value)}</td></tr>)}</tbody></table></div>
  </figure>;
}
