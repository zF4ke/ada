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
  assert.ok(failure({ consequences: [{ kind: 'reply', span, text: 'Answer', goal: 'Unauthorized work' }] }).issues?.some(issue => issue.keyword === 'additionalProperties'));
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
