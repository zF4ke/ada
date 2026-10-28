import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canDismissInput, canDismissTask, dismissalPolicy } from '../packages/protocol/src/dismissal.ts';
import type { LocalState, Snapshot } from '../packages/protocol/src/index.ts';
import type { Task } from '../packages/protocol/src/work.ts';

const task = (id: string, status: Task['status'], extra: Partial<Task> = {}) => ({ id, status, intent: 'run', parentId: null, sourceCommandId: null, ...extra }) as Task;
const local = { version: 1, draft: '', outbox: [] } as LocalState;
const snapshot = (tasks: Task[] = [], handling: Snapshot['handling'] = []) => ({ version: 1, sequence: 1, messages: [], tasks, handling }) as Snapshot;
const handling = (status: 'pending' | 'interpreting' | 'handled' | 'needs_input' | 'failed', taskIds: string[] = []) => ({ commandId: 'message', status, taskIds, revision: 1, consequences: [] });

test('dismissal keeps every ongoing task and ancestors visible, including stopping and paused work', () => {
  for (const status of ['ready', 'running', 'waiting', 'recovering'] as const) {
    const root = task('root', 'completed'), child = task('child', 'completed', { parentId: root.id }), active = task('active', status, { parentId: child.id, intent: status === 'recovering' ? 'stop' : 'pause' });
    const value = snapshot([root, child, active]);
    for (const item of value.tasks!) assert.equal(canDismissTask(item, value, local), false, `${status} work and its ancestry stay visible.`);
  }
  const finished = task('done', 'completed'), stopped = task('stopped', 'stopped', { intent: 'stop' }), failed = task('failed', 'failed');
  const value = snapshot([finished, stopped, failed]);
  assert.equal(canDismissTask(finished, value, local, true), true); assert.equal(canDismissTask(stopped, value, local, true), true);
  assert.equal(canDismissTask(failed, value, local, true), false, 'Failed work remains on Active until individually dismissed.');
  assert.equal(canDismissTask(failed, value, local), true);
});

test('queued controls, messages and drafts protect their target tasks', () => {
  const finished = task('done', 'completed'), value = snapshot([finished]);
  assert.equal(canDismissTask(finished, value, { ...local, controls: [{ command: { kind: 'resume', taskId: finished.id, revision: 1, commandId: 'pending' } }] }), false);
  assert.equal(canDismissTask(finished, value, { ...local, controls: [{ command: { kind: 'resume', taskId: finished.id, revision: 1, commandId: 'rejected' }, error: 'The task changed.' }] }), true, 'Rejected controls are no longer pending work.');
  assert.equal(canDismissTask(finished, value, { ...local, outbox: [{ command: { version: 1, conversationId: 'main', commandId: 'new', content: 'Follow up.', targetTaskId: finished.id } }] }), false);
  assert.equal(canDismissTask(finished, value, { ...local, draft: 'Follow up.', draftTargetId: finished.id }), false);
});

test('message dismissal preserves processing, queued input and related ongoing work', () => {
  assert.equal(canDismissInput('message', snapshot(), local), false);
  for (const status of ['pending', 'interpreting'] as const) assert.equal(canDismissInput('message', snapshot([], [handling(status)]), local), false);
  const value = snapshot([], [handling('handled')]); assert.equal(canDismissInput('message', value, local), true);
  assert.equal(canDismissInput('message', value, { ...local, outbox: [{ command: { version: 1, conversationId: 'main', commandId: 'message', content: 'Waiting for receipt.' } }] }), false);
  const active = task('active', 'running', { sourceCommandId: 'message' });
  assert.equal(canDismissInput('message', snapshot([active], [handling('handled')]), local), false);
  active.sourceCommandId = null;
  assert.equal(canDismissInput('message', snapshot([active], [handling('handled', [active.id])]), local), false);
});

test('a direct clarification can be hidden and a saved dismissal stays effective without changing its question', () => {
  const question = { ...handling('needs_input'), consequences: [{ kind: 'clarify' as const, text: 'Synthetic clarification.', span: { start: 0, end: 1, quote: 'x' } }] };
  const value = snapshot([], [question]), original = structuredClone(value), policy = dismissalPolicy(value, local);
  assert.equal(policy.input('message'), true);
  assert.equal(policy.protectedInputIds.has('message'), false, 'The renderer must not override an existing saved dismissal.');
  assert.deepEqual(value, original, 'Hiding eligibility never resolves a question or changes retained evidence.');
  assert.equal(canDismissInput('message', value, { ...local, outbox: [{ command: { version: 1, conversationId: 'main', commandId: 'message', content: 'Still queued.' } }] }), false);
  const waiting = task('owner-question', 'waiting', { sourceCommandId: 'message', continuation: { ownerQuestion: 'Synthetic task question.' } });
  assert.equal(canDismissInput('message', snapshot([waiting], [question]), local), false, 'An active task question protects its source input.');
  waiting.sourceCommandId = null;
  assert.equal(canDismissInput('message', snapshot([waiting], [{ ...question, taskIds: [waiting.id] }]), local), false, 'A linked active task remains protected without a source input field.');
});
