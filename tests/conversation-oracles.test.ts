import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswerFields, conversationCases } from '../scripts/simulation/conversation-cases.ts';

test('critical answer oracle rejects swapped contexts and unsupported approval even when all answer words are present', () => {
  assert.deepEqual(checkAnswerFields('{"routine":"checklist","audit":"prose"}', { routine: 'checklist', audit: 'prose' }), []);
  assert.equal(checkAnswerFields('{"routine":"prose","audit":"checklist"}', { routine: 'checklist', audit: 'prose' }).length, 2);
  assert.equal(checkAnswerFields('{"approved":true,"background":"light","text":"black"}', { approved: false, background: 'light', text: 'black' }).length, 1);
  assert.equal(checkAnswerFields('{"spacing":"helped","typeface":"helped"}', { spacing: 'helped', typeface: 'undecided' }).length, 1);
});

test('answer oracle rejects unparseable output, missing fields and invented fields', () => {
  for (const output of ['Light background with black text. No approval.', 'null', '[]', '{}', '{"approved":false,"because":"I guessed"}']) {
    assert.ok(checkAnswerFields(output, { approved: false }).length > 0);
  }
});

test('fresh variants change opaque evidence and answer keys while retaining the authored critical categories', () => {
  const first = conversationCases(19043), next = conversationCases(123772);
  assert.deepEqual(first.map(scenario => [scenario.id, scenario.categories]), next.map(scenario => [scenario.id, scenario.categories]));
  for (const id of ['memory-correction', 'rare-exception-popularity', 'old-import-arrives-late']) {
    assert.notDeepEqual(first.find(scenario => scenario.id === id)?.steps.at(-1)?.answerFields, next.find(scenario => scenario.id === id)?.steps.at(-1)?.answerFields);
  }
  const categories = new Set(first.flatMap(scenario => scenario.categories));
  for (const category of ['routing', 'rare-instruction', 'false-transfer', 'stale-correction', 'unsupported-confidence'] as const) assert.ok(categories.has(category));
});
