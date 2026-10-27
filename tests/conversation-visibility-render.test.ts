import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Conversation } from '../apps/desktop/src/renderer/conversation.tsx';
import type { Snapshot } from '../packages/protocol/src/index.ts';
import type { Task } from '../packages/protocol/src/work.ts';

const task = (extra: Partial<Task> = {}): Task => ({ id: 'answer', parentId: null, sourceCommandId: 'source', goal: 'Retained answer', status: 'completed', intent: 'run',
  model: 'fixture', revision: 1, generation: null, dependencies: [], waitReason: null, continuation: { result: { summary: 'The completed result.' } }, createdAt: '2026-10-27T10:00:00Z', updatedAt: '2026-10-27T10:00:00Z', ...extra });
const render = (snapshot: Snapshot, dismissed = new Set(['source'])) => renderToStaticMarkup(createElement(Conversation, { snapshot, dismissed, onInspect() {}, onDismiss() {} }));

test('a dismissed sourced answer stays hidden when reconnect paging omits its input and handling', () => {
  const snapshot: Snapshot = { version: 1, sequence: 2, messages: [], handling: [], tasks: [task()] };
  assert.ok(!render(snapshot).includes('The completed result.'), 'Saved dismissal survives the normal excluded-input page.');
  assert.ok(render(snapshot, new Set()).includes('The completed result.'), 'The same retained answer appears without dismissal.');
  const active = task({ id: 'child', parentId: 'answer', sourceCommandId: null, status: 'running', continuation: null });
  assert.ok(render({ ...snapshot, tasks: [task(), active] }).includes('The completed result.'), 'A live descendant overrides an old unsafe dismissal even without source handling.');
});

test('an old dismissed flag cannot hide a processing input or offer its dismissal', () => {
  const snapshot: Snapshot = { version: 1, sequence: 1, messages: [{ kind: 'input.accepted', commandId: 'source', sequence: 1, content: 'Keep the processing input.', receivedAt: '2026-10-27T10:00:00Z', handling: 'pending' }],
    handling: [{ commandId: 'source', revision: 1, status: 'interpreting', taskIds: [], consequences: [] }] };
  const output = render(snapshot);
  assert.ok(output.includes('Keep the processing input.'));
  assert.ok(!output.includes('aria-label="Dismiss saved input"'));
  assert.ok(!render({ ...snapshot, handling: [{ ...snapshot.handling![0]!, status: 'handled' }] }).includes('Keep the processing input.'));
});
