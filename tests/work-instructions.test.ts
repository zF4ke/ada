import { test } from 'node:test';
import assert from 'node:assert/strict';
import { taskInstructions } from '../apps/server/src/work/instructions.ts';
import owner from '../resources/prompts/work.md';
import identity from '../resources/prompts/identity.md';
import knowledge from '../resources/prompts/knowledge.md';
import writing from '../resources/prompts/writing.md';
import memoryRecall from '../resources/prompts/memory-recall.md';

test('owner assignments retain every shared instruction body in the complete composition', () => {
  assert.equal(taskInstructions('owner'), [owner, identity, knowledge, memoryRecall, writing].join('\n'));
});

test('automatic review has its own authority and completion contract without owner-task tool instructions', () => {
  const review = taskInstructions('memory-review');
  assert.match(review, /autonomous memory review/); assert.match(review, /native finish_task tool alone/);
  assert.match(review, /empty inspect_knowledge_processing page ends/);
  assert.ok(review.includes(identity)); assert.ok(review.includes(knowledge)); assert.ok(review.includes(memoryRecall)); assert.ok(review.includes(writing));
  assert.ok(!review.includes(owner)); assert.ok(!review.includes('The task goal is the owner')); assert.ok(!review.includes('use ask_owner'));
});
