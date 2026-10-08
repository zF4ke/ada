import { test } from 'node:test';
import assert from 'node:assert/strict';
import { interpretationValidationDiagnostic } from '../apps/server/src/conversation/validation-diagnostic.ts';

test('semantic diagnostics expose bounded deliberate detail without rejected content', () => {
  const error = Object.assign(new Error('invalid_input'), { detail: 'Missing note assignment. '.repeat(100) });
  const result = interpretationValidationDiagnostic(error, 'Private source', { consequences: [{ kind: 'reply', text: 'Private reply',
    span: { start: 0, end: 14, quote: 'Private source' } }], knowledge: [{ content: { kind: 'statement', text: 'Private memory' }, consequenceIndex: 0 }] });
  assert.equal(result.message.length, 512);
  assert.deepEqual(result.statementAssignments, [{ knowledgeIndex: 0, consequenceIndex: 0 }]);
  const diagnostic = JSON.stringify(result);
  for (const text of ['Private source', 'Private reply', 'Private memory']) assert.ok(!diagnostic.includes(text));
});

test('semantic diagnostics suggest only unique exact source positions', () => {
  const source = 'Start café. Keep café.';
  const result = interpretationValidationDiagnostic(new Error('invalid_input'), source, { consequences: [
    { kind: 'note', span: { start: 99, end: 100, quote: 'Start' } },
    { kind: 'tentative', span: { start: 99, end: 100, quote: 'café' } },
    { kind: 'reply', span: { start: 99, end: 100, quote: 'Absent' } },
  ] });
  assert.deepEqual(result.spans, [
    { consequenceIndex: 0, exactQuoteFound: true, exactSpan: { start: 0, end: 5 } },
    { consequenceIndex: 1, exactQuoteFound: true }, { consequenceIndex: 2, exactQuoteFound: false },
  ]);
  assert.deepEqual(result.noteConsequences, [{ consequenceIndex: 0, kind: 'note' }, { consequenceIndex: 1, kind: 'tentative' }]);
});
