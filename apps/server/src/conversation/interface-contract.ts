import type { ToolSchema } from '../models/request.ts';

/** Small discovery schema; the full vocabulary is read only for a visual reply. */
export const interfaceContractTool: ToolSchema = { type: 'function', function: {
  name: 'inspect_interface_contract', description: 'Read the native interactive reply component contract and a working example when an interactive explanation, comparison or calculator would help. Plain answers do not need this tool.',
  parameters: { type: 'object', properties: {}, additionalProperties: false, required: [] },
} };
export const interactiveReplySchema = { type: 'object', additionalProperties: false, required: ['version', 'state', 'nodes'], properties: {
  version: { const: 1 }, title: { type: 'string' }, state: { type: 'object', additionalProperties: { type: ['number', 'string', 'boolean'] } },
  nodes: { type: 'array', items: { type: 'object', properties: { kind: { type: 'string' } }, additionalProperties: true } },
} };
export function interfaceContract() {
  return {
    version: 1, placement: 'Set view on a reply consequence in interpret_input. Use text for the actual answer and omit view when prose is enough. The reply is retained normally, including its original state.',
    behavior: 'Native controls recalculate locally without model calls. A submit button sends a new owner message with selected field values; it cannot directly execute tools. Use a few meaningful components and minimal text. No HTML, JavaScript, CSS or external dependencies.',
    document: { version: 1, title: 'Optional meaningful heading', state: 'Object of named number/string/boolean initial values', nodes: 'Array of the components below' },
    components: [
      { kind: 'text', text: 'Value or expression' },
      { kind: 'group', layout: 'row | column', children: 'Component array. Row wraps at narrow widths.' },
      { kind: 'metric', label: 'Meaningful name', value: 'Value or expression', format: 'Optional number | percent', unit: 'Optional suffix' },
      { kind: 'table', columns: ['Heading'], rows: [['Value or expression']] },
      { kind: 'chart', variant: 'bar | line', points: [{ label: 'Category', value: 'Numeric value or expression' }] },
      { kind: 'slider', key: 'existing numeric state field', label: 'Control name', min: 0, max: 100, step: 1 },
      { kind: 'number', key: 'existing numeric state field', label: 'Control name', min: 0, max: 100, step: 1 },
      { kind: 'select', key: 'existing string state field', label: 'Control name', options: [{ label: 'Visible label', value: 'stored value' }] },
      { kind: 'toggle', key: 'existing boolean state field', label: 'Control name' },
      { kind: 'submit', label: 'Action name', prompt: 'New message asking Ada what to do', fields: ['existing state fields to include'] },
    ],
    values: 'A string, finite number or boolean; {get:"stateField"}; or {op:"operation",args:[values]}. Operations: add, subtract, multiply, divide, pow, min, max, round, if, eq, lt, concat. subtract/divide/pow/eq/lt take two arguments, round one, if three. if chooses lazily. Percent formats a fraction. No currency assumptions.',
    example: { version: 1, state: { people: 4, total: 48 }, nodes: [
      { kind: 'slider', key: 'people', label: 'People', min: 1, max: 12, step: 1 },
      { kind: 'number', key: 'total', label: 'Total bill', min: 0, max: 10000, step: 0.01 },
      { kind: 'metric', label: 'Per person', value: { op: 'divide', args: [{ get: 'total' }, { get: 'people' }] }, format: 'number' },
    ] },
  };
}
