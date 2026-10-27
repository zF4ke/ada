import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { connectTaskFollowThrough } from '../apps/server/src/conversation/follow-through-trigger.ts';

test('progress and delivered task answers never rescan legacy conversation findings', () => {
  const work = new EventEmitter(); let calls = 0;
  const stop = connectTaskFollowThrough(work, { kick() { calls++; } });
  for (let index = 0; index < 100; index++) work.emit('change');
  const task = { sourceCommandId: 'source', parentId: null, purpose: 'owner', intent: 'run', status: 'completed', continuation: { result: { summary: 'Already delivered.' } } };
  work.emit('terminal', task); assert.equal(calls, 0);
  work.emit('terminal', { ...task, continuation: null }); assert.equal(calls, 1);
  work.emit('terminal', { ...task, status: 'failed', continuation: { result: {} } }); assert.equal(calls, 2);
  for (const changed of [{ parentId: 'parent' }, { sourceCommandId: null }, { purpose: 'memory-review' }, { intent: 'stop' }, { status: 'running' }]) work.emit('terminal', { ...task, continuation: null, ...changed });
  assert.equal(calls, 2); stop(); work.emit('terminal', { ...task, continuation: null }); assert.equal(calls, 2);
});
