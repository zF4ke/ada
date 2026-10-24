import { interactivePolicy, type InteractiveDocument, type InteractiveNode, type InteractiveState } from './interactive-types.ts';
import { interactiveKey, validateInteractiveValue } from './interactive-expression.ts';
export type { InteractiveDocument, InteractiveNode, InteractiveState, InteractiveValue } from './interactive-types.ts';

const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= interactivePolicy.text;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
function fields(node: Record<string, unknown>, required: string[], optional: string[] = []) {
  if (required.some(key => !Object.hasOwn(node, key)) || Object.keys(node).some(key => !['kind', ...required, ...optional].includes(key))) throw Error(`Invalid fields for interactive ${node.kind}.`);
}
export function parseInteractiveDocument(raw: unknown): InteractiveDocument {
  if (!object(raw) || raw.version !== 1 || !Array.isArray(raw.nodes) || !raw.nodes.length || !object(raw.state)
    || Object.keys(raw).some(key => !['version', 'title', 'state', 'nodes'].includes(key)) || raw.title !== undefined && !text(raw.title)
    || Object.keys(raw.state).length > interactivePolicy.stateFields) throw Error('Invalid interactive reply document.');
  if (new TextEncoder().encode(JSON.stringify(raw)).byteLength > interactivePolicy.bytes) throw Error(`Interactive reply exceeds the UTF-8 limit of ${interactivePolicy.bytes} bytes.`);
  for (const [key, value] of Object.entries(raw.state)) if (!interactiveKey(key) || !['string', 'number', 'boolean'].includes(typeof value) || typeof value === 'number' && !Number.isFinite(value) || typeof value === 'string' && value.length > interactivePolicy.text) throw Error('Invalid interactive state field.');
  const state = raw.state as InteractiveState, controls = new Set<string>(); let count = 0;
  function node(value: unknown, depth: number): asserts value is InteractiveNode {
    if (++count > interactivePolicy.nodes || depth > interactivePolicy.depth || !object(value)) throw Error('Interactive reply is too complex.');
    const expression = (entry: unknown) => validateInteractiveValue(entry, state);
    if (value.kind === 'text') { fields(value, ['text']); expression(value.text); }
    else if (value.kind === 'group') {
      fields(value, ['layout', 'children']);
      if (!['row', 'column'].includes(String(value.layout)) || !Array.isArray(value.children) || !value.children.length) throw Error('Invalid interactive group.');
      for (const child of value.children) node(child, depth + 1);
    } else if (value.kind === 'metric') {
      fields(value, ['label', 'value'], ['format', 'unit']); expression(value.value);
      if (!text(value.label) || value.unit !== undefined && !text(value.unit) || value.format !== undefined && !['number', 'percent'].includes(String(value.format))) throw Error('Invalid interactive metric.');
    } else if (value.kind === 'table') {
      fields(value, ['columns', 'rows']);
      if (!Array.isArray(value.columns) || !value.columns.length || value.columns.length > 12 || !value.columns.every(text) || !Array.isArray(value.rows) || value.rows.length > interactivePolicy.points) throw Error('Invalid interactive table.');
      for (const row of value.rows) { if (!Array.isArray(row) || row.length !== value.columns.length) throw Error('Interactive table columns and cells must match.'); row.forEach(expression); }
    } else if (value.kind === 'chart') {
      fields(value, ['variant', 'points']);
      if (!['bar', 'line'].includes(String(value.variant)) || !Array.isArray(value.points) || !value.points.length || value.points.length > interactivePolicy.points) throw Error('Invalid interactive chart.');
      for (const point of value.points) { if (!object(point) || !text(point.label) || Object.keys(point).some(key => !['label', 'value'].includes(key))) throw Error('Invalid chart point.'); expression(point.value); }
    } else if (value.kind === 'submit') {
      fields(value, ['label', 'prompt', 'fields']);
      if (!text(value.label) || !text(value.prompt) || !Array.isArray(value.fields) || !value.fields.every(key => interactiveKey(key) && Object.hasOwn(state, key))) throw Error('Invalid interactive submit control.');
    } else if (['slider', 'number', 'select', 'toggle'].includes(String(value.kind))) {
      const range = value.kind === 'slider' || value.kind === 'number';
      fields(value, ['key', 'label', ...(range ? ['min', 'max', 'step'] : value.kind === 'select' ? ['options'] : [])]);
      if (!interactiveKey(value.key) || !text(value.label) || !Object.hasOwn(state, value.key) || controls.has(value.key)) throw Error('Interactive controls need unique existing state fields.');
      controls.add(value.key);
      if (range && (!finite(value.min) || !finite(value.max) || !finite(value.step) || value.max <= value.min || value.step <= 0 || typeof state[value.key] !== 'number' || Number(state[value.key]) < value.min || Number(state[value.key]) > value.max)) throw Error('Invalid interactive numeric range.');
      if (value.kind === 'toggle' && typeof state[value.key] !== 'boolean') throw Error('Interactive toggle needs a boolean.');
      if (value.kind === 'select' && (!Array.isArray(value.options) || !value.options.length || value.options.length > 32 || !value.options.every(option => object(option) && text(option.label) && text(option.value) && Object.keys(option).every(key => ['label', 'value'].includes(key))) || !value.options.some(option => option.value === state[value.key as string]))) throw Error('Invalid interactive selection.');
    } else throw Error('Unknown interactive component. Read inspect_interface_contract.');
  }
  for (const entry of raw.nodes) node(entry, 0);
  return structuredClone(raw) as InteractiveDocument;
}
