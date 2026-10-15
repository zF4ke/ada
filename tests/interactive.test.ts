import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInteractiveDocument } from '../packages/protocol/src/interactive.ts';
import { evaluateInteractive } from '../packages/protocol/src/interactive-expression.ts';
import { parseConsequences } from '../packages/protocol/src/interpretation.ts';
import { interfaceContract, interfaceContractTool } from '../apps/server/src/conversation/interface-contract.ts';
import { interpretationTools } from '../apps/server/src/conversation/tools.ts';
import { CommandError } from '../packages/protocol/src/index.ts';

test('native calculator contract parses and reacts to input without a model call', () => {
  const document = parseInteractiveDocument(interfaceContract().example);
  const metric = document.nodes.find(node => node.kind === 'metric');
  assert.ok(metric && metric.kind === 'metric');
  assert.equal(evaluateInteractive(metric.value, document.state), 12);
  assert.equal(evaluateInteractive(metric.value, { ...document.state, people: 6 }), 8);
  assert.equal(evaluateInteractive({ op: 'if', args: [false, { op: 'divide', args: [1, 0] }, 'No bill'] }, {}), 'No bill');
  assert.throws(() => evaluateInteractive({ op: 'divide', args: [1, 0] }, {}), /no finite result/);
});

test('ordinary replies remain valid and native views retain exact source evidence', () => {
  const source = 'Help split this bill', span = { start: 0, end: source.length, quote: source };
  const plain = parseConsequences([{ kind: 'reply', text: 'Divide the total by the number of people.', span }], source);
  assert.equal(plain[0]?.kind, 'reply'); assert.equal('view' in plain[0]!, false);
  const view = interfaceContract().example;
  const visual = parseConsequences([{ kind: 'reply', text: 'Adjust the group size below.', view, span }], source);
  assert.equal(visual[0]?.kind, 'reply');
  if (visual[0]?.kind !== 'reply') throw Error('Expected reply.');
  assert.deepEqual(visual[0].view, view);
  const reply = interpretationTools.find(tool => tool.function.name === 'interpret_input')!;
  assert.ok(JSON.stringify(reply).includes('view'));
  assert.ok(interpretationTools.includes(interfaceContractTool));
});

test('untrusted interactive data cannot execute scripts or access undeclared state', () => {
  const document = interfaceContract().example;
  for (const nodes of [
    [{ kind: 'html', text: '<script>steal()</script>' }],
    [{ kind: 'text', text: { get: 'missing' } }],
    [{ kind: 'text', text: { op: 'eval', args: ['globalThis'] } }],
    [{ kind: 'text', text: 'valid', onClick: 'steal()' }],
    [{ kind: 'slider', key: 'people', label: 'People', min: 0, max: 12, step: 0 }],
  ]) assert.throws(() => parseInteractiveDocument({ ...document, nodes }));
  assert.throws(() => parseInteractiveDocument({ ...document, state: JSON.parse('{"__proto__":1}') }));
  assert.throws(() => parseConsequences([{ kind: 'reply', text: 'Result', view: { ...document, nodes: [{ kind: 'html' }] }, span: { start: 0, end: 1, quote: 'x' } }], 'x'), error => error instanceof CommandError && error.code === 'invalid_input' && error.message.includes('interactive component'));
});

test('interactive controls and data preserve a coherent declaration', () => {
  assert.throws(() => parseInteractiveDocument({ version: 1, state: { n: 2 }, nodes: [
    { kind: 'slider', key: 'n', label: 'Count', min: 0, max: 3, step: 1 },
    { kind: 'number', key: 'n', label: 'Again', min: 0, max: 3, step: 1 },
  ] }), /unique existing/);
  assert.throws(() => parseInteractiveDocument({ version: 1, state: {}, nodes: [{ kind: 'table', columns: ['A', 'B'], rows: [[1]] }] }), /columns and cells/);
  const document = parseInteractiveDocument({ version: 1, state: { mode: 'cost', ready: false }, nodes: [
    { kind: 'select', key: 'mode', label: 'Show', options: [{ label: 'Cost', value: 'cost' }] },
    { kind: 'toggle', key: 'ready', label: 'Ready' },
    { kind: 'chart', variant: 'bar', points: [{ label: 'Before', value: -4 }, { label: 'After', value: 8 }] },
    { kind: 'submit', label: 'Ask Ada', prompt: 'Explain my selection', fields: ['mode', 'ready'] },
  ] });
  assert.equal(document.nodes.length, 4);
});
