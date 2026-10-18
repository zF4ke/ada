import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluationRequest } from '../scripts/simulation/evaluation-session.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';

test('parallel evaluation cases isolate the owner session while preserving within-case native continuity', () => {
  const original = parseModelRequest({ id: '00000000-0000-4000-8000-000000000001', model: 'fixture', sessionId: 'conversation-main', messages: [{ role: 'user', content: 'Synthetic fixture.' }] });
  const first = evaluationRequest(original, 'run-one-case-one'), second = evaluationRequest(original, 'run-one-case-two');
  assert.notEqual(first.sessionId, original.sessionId); assert.notEqual(first.sessionId, second.sessionId);
  assert.equal(evaluationRequest({ ...original, id: 'next-turn' }, 'run-one-case-one').sessionId, first.sessionId);
  assert.equal(evaluationRequest(original, 'run-two-case-one').messages, original.messages);
  assert.equal(original.sessionId, 'conversation-main'); assert.match(first.sessionId!, /^[A-Za-z0-9_-]{1,128}$/);
});
