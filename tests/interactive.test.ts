import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInteractiveDocument } from '../packages/protocol/src/interactive.ts';
import { evaluateInteractive } from '../packages/protocol/src/interactive-expression.ts';
import { parseConsequences } from '../packages/protocol/src/interpretation.ts';
import { interfaceContract, interfaceContractTool } from '../apps/server/src/conversation/interface-contract.ts';
import { interpretationTools } from '../apps/server/src/conversation/tools.ts';
import { CommandError } from '../packages/protocol/src/index.ts';
import { interactivePolicy } from '../packages/protocol/src/interactive-types.ts';

test('interactive documents enforce the exact UTF-8 boundary for ASCII and Unicode', () => {
  const ascii = { version: 1, state: Object.fromEntries(Array.from({ length: 10 }, (_, index) => ['value' + index, 'a'.repeat(7800)])), nodes: [{ kind: 'text', text: 'Boundary fixture' }] };
  let remaining = interactivePolicy.bytes - Buffer.byteLength(JSON.stringify(ascii));
  for (const key of Object.keys(ascii.state)) { const padding = Math.min(8000 - ascii.state[key]!.length, remaining); ascii.state[key] += 'x'.repeat(padding); remaining -= padding; }
  assert.equal(remaining, 0); assert.equal(Buffer.byteLength(JSON.stringify(ascii)), interactivePolicy.bytes); assert.ok(parseInteractiveDocument(ascii));
  ascii.state.value9 += 'x'; assert.throws(() => parseInteractiveDocument(ascii), /UTF-8 limit of 80000 bytes/);

  const unicode = { version: 1, state: { a: '漢'.repeat(7000), b: '漢'.repeat(7000), c: '漢'.repeat(7000), d: '' }, nodes: [{ kind: 'text', text: 'Boundary fixture' }] };
  remaining = interactivePolicy.bytes - Buffer.byteLength(JSON.stringify(unicode)); unicode.state.d = '漢'.repeat(Math.floor(remaining / 3)) + 'x'.repeat(remaining % 3);
  assert.equal(Buffer.byteLength(JSON.stringify(unicode)), interactivePolicy.bytes); assert.ok(JSON.stringify(unicode).length < interactivePolicy.bytes); assert.ok(parseInteractiveDocument(unicode));
  unicode.state.d += '漢'; assert.throws(() => parseInteractiveDocument(unicode), /UTF-8 limit of 80000 bytes/);
});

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
