import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitInterpretationContext } from '../apps/server/src/conversation/context-policy.ts';
import { interpreterToolResultBytes } from '../apps/server/src/models/context-budget.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { interpretationTools } from '../apps/server/src/conversation/tools.ts';

test('million-token capacity does not expand a short conversation into an oversized working context', () => {
  const currentSource = { commandId: 'current', content: 'Why did you use that punctuation?' };
  const request = parseModelRequest({ id: '00000000-0000-0000-0000-000000000001', model: 'z-ai/glm-5.3-flash',
    messages: [{ role: 'system', content: 'Shared instructions. '.repeat(500) }, { role: 'user', content: JSON.stringify({ currentSource,
      history: { items: Array.from({ length: 12 }, (_, i) => ({ commandId: `history-${i}`, sequence: 12 - i, content: 'Retained history. '.repeat(1000) })), direction: 'before' },
      knowledge: { guidance: [], candidates: Array.from({ length: 12 }, (_, i) => ({ record: { recordId: `record-${i}`, revisionId: `revision-${i}`,
        kind: 'source', content: { kind: 'source', text: 'Original evidence. '.repeat(1000) } } })) } }) }], tools: interpretationTools });
  const before = JSON.stringify(request), fitted = fitInterpretationContext(request, 1048576, 8192);
  assert.ok(Buffer.byteLength(JSON.stringify(fitted)) <= 48 * 1024, 'Short chat must use a working budget independent of maximum model capacity.');
  assert.deepEqual(JSON.parse(fitted.messages[1]!.content as string).currentSource, currentSource);
  assert.equal(JSON.stringify(request), before);
  assert.deepEqual(fitInterpretationContext(fitted, 1048576, 8192), fitted);
});

test('conversation retrieval budget stays bounded on large and unknown-capacity cloud routes', () => {
  assert.ok(interpreterToolResultBytes(1048576, 1)! <= 16 * 1024);
  assert.ok(interpreterToolResultBytes(undefined, 1)! <= 16 * 1024);
});

test('an exact long current source remains intact even when it exceeds the preferred working budget', () => {
  const currentSource = { content: 'Exact current material. '.repeat(4000) };
  const request = parseModelRequest({ id: '00000000-0000-0000-0000-000000000002', model: 'cloud',
    messages: [{ role: 'system', content: 'Instructions' }, { role: 'user', content: JSON.stringify({ currentSource,
      history: { items: [{ commandId: 'old', sequence: 1, content: 'Optional history. '.repeat(10000) }], direction: 'before' } }) }] });
  const fitted = fitInterpretationContext(request, 1048576, 8192);
  const payload = JSON.parse(fitted.messages[1]!.content as string);
  assert.deepEqual(payload.currentSource, currentSource);
  assert.equal(payload.history.items.length, 0);
});
