import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScreenActivity, type ScreenFeedbackView } from '../apps/server/src/work/screen-feedback.ts';

const bounds = { left: -1200, top: -300, right: -100, bottom: 500 };
test('one overlay follows active computer tasks, waits quietly and closes on Stop or shutdown', async () => {
  const frames: (ScreenFeedbackView | undefined)[] = [];
  const activity = new ScreenActivity({ async render(view) { frames.push(view); } });
  await activity.show('first', { phase: 'thinking', bounds });
  await activity.show('second', { phase: 'acting', bounds, point: { x: -1000, y: -200 } });
  await activity.taskState('second', true, true);
  assert.equal(frames.at(-1)?.phase, 'thinking', 'A waiting task must not hide another active computer task.');
  await activity.taskState('first', true, true);
  assert.equal(frames.at(-1)?.phase, 'waiting'); assert.equal(frames.at(-1)?.point, undefined);
  await activity.retainOnly(new Set(['first']));
  assert.equal(frames.at(-1)?.phase, 'waiting');
  await activity.taskState('first', false, false);
  assert.equal(frames.at(-1), undefined);
  await activity.show('third', { phase: 'thinking', bounds });
  await activity.close(); assert.equal(frames.at(-1), undefined);
});

test('queued feedback cannot reappear after cleanup and a failed host can be retried', async () => {
  let release: () => void = () => {};
  let count = 0;
  const frames: (ScreenFeedbackView | undefined)[] = [];
  const activity = new ScreenActivity({ async render(view) {
    if (++count === 1) { await new Promise<void>(resolve => { release = resolve; }); throw new Error('Host failed'); }
    frames.push(view);
  } });
  const shown = activity.show('first', { phase: 'acting', bounds });
  const rejected = assert.rejects(shown, /Host failed/);
  await new Promise(resolve => setImmediate(resolve));
  const closed = activity.close(); release(); await rejected; await closed;
  assert.equal(frames.at(-1), undefined);
  await activity.show('second', { phase: 'thinking', bounds });
  assert.equal(frames.at(-1)?.phase, 'thinking');
  await activity.close();
});
