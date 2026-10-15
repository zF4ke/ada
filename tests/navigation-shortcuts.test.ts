import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { navigationShortcut, parseNavigationShortcuts } from '../packages/protocol/src/navigation.ts';
import { LocalStateStore } from '../apps/desktop/src/local-state.ts';

test('shortcut changes survive restart, disable defaults and reject duplicate actions', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada shortcuts ')), path = join(directory, 'input.json');
  try {
    const local = new LocalStateStore(path); await local.load();
    const shortcuts = parseNavigationShortcuts({ tasks: 'Ctrl+Alt+T', share: null });
    await local.change(state => ({ ...state, navigationShortcuts: shortcuts }));
    const reopened = new LocalStateStore(path); await reopened.load();
    const event = { key: 't', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false };
    assert.equal(navigationShortcut(event, reopened.read().navigationShortcuts), 'tasks');
    assert.equal(navigationShortcut({ ...event, key: '2', altKey: false }, shortcuts), undefined);
    assert.equal(navigationShortcut({ ...event, key: 'S', altKey: false, shiftKey: true }, shortcuts), undefined);
    assert.equal(navigationShortcut({ ...event, key: 'E', altKey: false, shiftKey: true }, shortcuts), 'expand');
    assert.throws(() => parseNavigationShortcuts({ tasks: 'Ctrl+1' }), /different shortcut/);
    assert.throws(() => parseNavigationShortcuts({ share: 'Ctrl+Shift+P' }), /different shortcut/);
    assert.throws(() => parseNavigationShortcuts({ tasks: 'T' }), /Use Ctrl or Alt/);
    assert.throws(() => parseNavigationShortcuts({ unknown: 'Ctrl+9' }), /Use Ctrl or Alt/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
