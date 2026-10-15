import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScreenWindowSelections, type ScreenWindow } from '../apps/server/src/work/screen-windows.ts';

const window = (): ScreenWindow => ({ window: '123', pid: 4, processStartedAt: new Date().toISOString(), observedAt: new Date().toISOString(), executable: 'C:/fixture.exe', title: 'Fixture', minimized: false });
test('window IDs bind to one task and latest inventory, and stop invalidates selection', () => {
  const selections = new ScreenWindowSelections(), native = window();
  const [first] = selections.replace('task', [native]);
  assert.equal(selections.get('task', first!.id), native);
  assert.throws(() => selections.get('other-task', first!.id), /this task/);
  selections.replace('task', [window()]);
  assert.throws(() => selections.get('task', first!.id), /latest/);
  const [next] = selections.replace('task', [window()]); selections.retainOnly(new Set());
  assert.throws(() => selections.get('task', next!.id), /latest/);
});
test('malformed native identity cannot become a selectable window', () => {
  const selections = new ScreenWindowSelections();
  assert.throws(() => selections.replace('task', [{ ...window(), pid: 0 }]), /Invalid native/);
  assert.throws(() => selections.replace('task', [{ ...window(), window: 'guessed handle' }]), /Invalid native/);
  assert.throws(() => selections.replace('task', [{ ...window(), observedAt: 'not a date' }]), /Invalid native/);
});
