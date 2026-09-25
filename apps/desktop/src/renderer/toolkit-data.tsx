import { useState } from 'react';

export const fieldLabel = (name: string) => { const text = name.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };
const scalar = (value: unknown) => value === null || typeof value !== 'object';
const text = (value: unknown) => value === null ? 'None' : typeof value === 'boolean' ? value ? 'Yes' : 'No' : String(value);

export function ToolkitData({ value, depth = 0 }: { value: unknown; depth?: number }) {
  const [limit, setLimit] = useState(20);
  if (scalar(value)) return <span>{text(value)}</span>;
  if (depth > 4) return <details><summary>View details</summary><pre>{JSON.stringify(value, null, 2)}</pre></details>;
  if (Array.isArray(value)) {
    if (!value.length) return <span className="toolkit-muted">No entries.</span>;
    const columns = value.slice(0, limit).every(item => item && !Array.isArray(item) && typeof item === 'object' && Object.values(item).every(scalar))
      ? [...new Set(value.slice(0, limit).flatMap(item => Object.keys(item)))] : [];
    return <><div className="toolkit-data-scroll">{columns.length ? <table><thead><tr>{columns.map(key => <th key={key}>{fieldLabel(key)}</th>)}</tr></thead><tbody>{value.slice(0, limit).map((item, index) => <tr key={index}>{columns.map(key => <td key={key}>{key in item ? text(item[key]) : '—'}</td>)}</tr>)}</tbody></table>
      : <ul>{value.slice(0, limit).map((item, index) => <li key={index}><ToolkitData value={item} depth={depth + 1} /></li>)}</ul>}</div>
      {value.length > limit && <button className="toolkit-secondary" onClick={() => setLimit(limit + 20)}>Show more ({value.length - limit})</button>}</>;
  }
  return <dl className="toolkit-data">{Object.entries(value as Record<string, unknown>).map(([key, item]) => <div key={key}><dt>{fieldLabel(key)}</dt><dd><ToolkitData value={item} depth={depth + 1} /></dd></div>)}</dl>;
}
