import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultDisplay, parseDisplayPreferences } from '../packages/protocol/src/display.ts';
import { displayWindowSize } from '../apps/desktop/src/display-geometry.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';

test('display preferences reject invalid values before they can resize or zoom a window', () => {
  assert.deepEqual(parseDisplayPreferences(defaultDisplay), defaultDisplay);
  for (const value of [null, [], { ...defaultDisplay, windowSize: 60 }, { ...defaultDisplay, windowSize: 101 }, { ...defaultDisplay, interfaceScale: Infinity }, { ...defaultDisplay, interfaceScale: 205 }, { ...defaultDisplay, interfaceScale: 76 }, { ...defaultDisplay, fitToContent: 'yes' }, { ...defaultDisplay, other: true }]) assert.throws(() => parseDisplayPreferences(value), /Invalid display settings/);
});

test('window size changes both dimensions proportionally and clamps them together to the available screen', () => {
  const area = { width: 1920, height: 1080 };
  assert.deepEqual(displayWindowSize(defaultDisplay, area), { width: 680, height: 620 });
  assert.deepEqual(displayWindowSize({ ...defaultDisplay, windowSize: 110 }, area), { width: 748, height: 682 });
  for (const expanded of [false, true]) {
    const small = displayWindowSize({ ...defaultDisplay, windowSize: 150, interfaceScale: 200 }, { width: 800, height: 600 }, expanded);
    const ratio = expanded ? 1040 / 900 : 680 / 620;
    assert.ok(small.width <= 800 - 112 - 12 - 32 && small.height <= 568);
    assert.ok(Math.abs(small.width / small.height - ratio) < .005);
  }
  assert.deepEqual(displayWindowSize({ ...defaultDisplay, interfaceScale: 200 }, area), displayWindowSize(defaultDisplay, area), 'Interface scale does not resize the window when screen space is available.');
});

test('display settings survive a restart without replacing the saved draft or shortcut', async t => {
  const root = await mkdtemp(join(tmpdir(), 'Ada display preferences ')); t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'input.json'), first = new LocalStateStore(path); await first.load();
  await first.saveDraft('Keep this draft.');
  const display = { windowSize: 110, interfaceScale: 125, fitToContent: false };
  await first.change(value => ({ ...value, display, shortcut: 'Control+Shift+Space' }));
  const next = new LocalStateStore(path); await next.load();
  assert.deepEqual(next.read().display, display); assert.equal(next.read().draft, 'Keep this draft.'); assert.equal(next.read().shortcut, 'Control+Shift+Space');
});
