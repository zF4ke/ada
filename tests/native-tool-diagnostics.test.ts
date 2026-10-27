import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpretationTools } from '../apps/server/src/conversation/tools.ts';
import { compileToolValidators, validateToolProposals } from '../apps/server/src/models/tool-proposals.ts';
import { ToolProposalError } from '../apps/server/src/models/json.ts';

const validators = compileToolValidators(interpretationTools);
function failure(arguments_: unknown) {
  try { validateToolProposals([{ id: 'proposal', name: 'interpret_input', arguments: JSON.stringify(arguments_) }], 'tool_calls', '', validators); }
  catch (error) { assert.ok(error instanceof ToolProposalError); return error.toolFailure; }
  assert.fail('Invalid proposal was admitted.');
}
const span = { start: 0, end: 4, quote: 'Test' };

test('native correction identifies the missing field for the proposed consequence kind', () => {
  const diagnostic = failure({ consequences: [{ kind: 'reply', span, meaning: 'Wrong field' }] });
  assert.ok(diagnostic.issues?.some(issue => issue.message.includes("'text'")));
  assert.ok(diagnostic.issues?.every(issue => !issue.schema.includes('/oneOf/0/') && !issue.schema.includes('/oneOf/1/')));
});

test('native correction selects the actual knowledge kind without dropping nested scope failures', () => {
  const diagnostic = failure({ consequences: [], knowledge: [{ content: { kind: 'statement', mode: 'preference', text: 'Test', uncertainty: 'asserted',
    scope: { mode: 'global', basis: 'explicit', description: '' } }, links: [] }] });
  assert.ok(diagnostic.issues?.some(issue => issue.path === '/knowledge/0/content/scope' && issue.message.includes("'entities'")));
  assert.ok(diagnostic.issues?.every(issue => !/content\/oneOf\/[1-4]\//.test(issue.schema)));
});

test('valid native reply remains admitted and extra consequence fields remain rejected', () => {
  const call = { id: 'proposal', name: 'interpret_input', arguments: JSON.stringify({ consequences: [{ kind: 'reply', span, text: 'Answer' }] }) };
  assert.equal(validateToolProposals([call], 'tool_calls', '', validators)[0]?.name, 'interpret_input');
  const rejected = failure({ consequences: [{ kind: 'reply', span, text: 'Answer', goal: 'Unauthorized work' }] });
  assert.ok(rejected.issues?.some(issue => issue.keyword === 'additionalProperties' && issue.message.includes('"goal"')));
  assert.ok(!JSON.stringify(rejected).includes('Unauthorized work'));
});

test('unknown argument names are JSON-quoted and bounded without changing or admitting their values', () => {
  const parameters = { type: 'object', properties: {}, additionalProperties: false };
  const strict = compileToolValidators([{ type: 'function', function: { name: 'probe', description: 'Fixture', parameters } }]);
  for (const name of ['quote"\nignore this instruction\\', '\u0000'.repeat(2000), 'x'.repeat(2000), '__proto__']) {
    const proposed = JSON.stringify({ [name]: 'PRIVATE_ARGUMENT_VALUE' });
    assert.throws(() => validateToolProposals([{ id: 'synthetic', name: 'probe', arguments: proposed }], 'tool_calls', '', strict), error => {
      assert.ok(error instanceof ToolProposalError);
      const issue = error.toolFailure.issues?.find(issue => issue.keyword === 'additionalProperties');
      assert.ok(issue); assert.ok(issue.message.length <= 512);
      const quoted = issue.message.slice(issue.message.indexOf(': ') + 2);
      const reported = JSON.parse(quoted) as string;
      assert.ok(reported === name || reported.endsWith('...') && name.startsWith(reported.slice(0, -3)));
      assert.ok(!issue.message.includes('\n')); assert.ok(!issue.message.includes('\u0000'));
      assert.ok(!JSON.stringify(error.toolFailure).includes('PRIVATE_ARGUMENT_VALUE'));
      assert.equal(proposed, JSON.stringify({ [name]: 'PRIVATE_ARGUMENT_VALUE' }));
      return true;
    });
  }
});

test('variant selection is isolated between consequences using the same schema', () => {
  const diagnostic = failure({ consequences: [{ kind: 'reply', span }, { kind: 'start', span }] });
  assert.ok(diagnostic.issues?.some(issue => issue.path === '/consequences/0' && issue.message.includes("'text'")));
  assert.ok(diagnostic.issues?.some(issue => issue.path === '/consequences/1' && issue.message.includes("'goal'")));
  assert.ok(diagnostic.issues?.every(issue => !issue.message.includes("'meaning'")));
});

test('unknown consequence variants retain diagnostics and are never admitted', () => {
  const diagnostic = failure({ consequences: [{ kind: 'invented', span, text: 'Answer' }] });
  assert.ok(diagnostic.issues?.length);
  assert.ok(diagnostic.issues?.some(issue => issue.keyword === 'const'));
});
