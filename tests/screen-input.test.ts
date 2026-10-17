import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ScreenTools } from '../apps/server/src/work/screen.ts';
import { ScreenActivity } from '../apps/server/src/work/screen-feedback.ts';
import { validateScreenInput, screenNavigationKeys } from '../apps/server/src/work/screen-input.ts';
import { WindowsProcess, type ProcessRequest } from '../apps/server/src/work/process.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { screenObservationRequest } from '../apps/server/src/work/screen-target.ts';

test('Ada observation derives executable identity internally and rejects arbitrary targets', () => {
  assert.deepEqual(screenObservationRequest('C:/Ada'), { action: 'observe', target: 'foreground', mode: 'passive' });
  assert.deepEqual(screenObservationRequest('C:/Ada', 'ada'), { action: 'observe', target: 'ada', mode: 'passive', expectedExecutable: join('C:/Ada', 'app', 'Ada.exe') });
  for (const target of ['C:/other/App.exe', 'other', {}, null]) assert.throws(() => screenObservationRequest('C:/Ada', target), /foreground window/);
});

test('screen navigation accepts bounded wheel steps and explicit keys, rejecting malformed input', () => {
  validateScreenInput({ action: 'scroll', x: 4, y: 5, deltaY: 3 });
  validateScreenInput({ action: 'scroll', x: 4, y: 5, deltaX: -20 });
  validateScreenInput({ action: 'click', x: 4, y: 5, button: 'right', clickCount: 2, modifiers: ['Shift'] });
  validateScreenInput({ action: 'drag', x: 4, y: 5, toX: 40, toY: 50, button: 'middle' });
  validateScreenInput({ action: 'move', x: 4, y: 5 });
  validateScreenInput({ action: 'key', key: 'A', modifiers: ['Control', 'Shift'] });
  validateScreenInput({ action: 'key', key: 'E', modifiers: ['Windows'] });
  for (const key of screenNavigationKeys) validateScreenInput({ action: 'key', key });
  for (const args of [
    { action: 'scroll', x: 4, y: 5 }, { action: 'scroll', x: 4, y: 5, deltaY: 21 },
    { action: 'scroll', x: 4, y: 5, deltaY: 1.5 }, { action: 'scroll', x: -1, y: 5, deltaY: 1 },
    { action: 'scroll', deltaY: 1 }, { action: 'key', key: 'Alt+F4' }, { action: 'key' },
    { action: 'key', key: 'A', modifiers: ['Control', 'Control'] }, { action: 'key', key: 'A', modifiers: ['Other'] },
    { action: 'click', x: 1, y: 1, button: 'other' }, { action: 'click', x: 1, y: 1, clickCount: 3 },
    { action: 'drag', x: 1, y: 1, toX: 4 }, { action: 'type', text: 'literal', modifiers: ['Control'] },
  ]) assert.throws(() => validateScreenInput(args));
});

class FakeScreenProcess extends WindowsProcess {
  readonly requests: Record<string, unknown>[] = [];
  denyFocus = false;
  override async run(request: ProcessRequest, signal: AbortSignal, authorize: () => Promise<boolean>) {
    assert.equal(signal.aborted, false); assert.equal(await authorize(), true);
    const input = JSON.parse(request.input!.toString()); this.requests.push(input);
    if (input.action === 'windows') return { outcome: 'exited' as const, started: true, released: true, exitCode: 0,
      stdout: JSON.stringify({ windows: [{ window: '9', pid: 123, processStartedAt: '2026-10-15T00:00:00Z', executable: 'C:/fixture.exe', title: 'Fake target', observedAt: new Date().toISOString(), minimized: false }], truncated: false }), stderr: '', outputBytes: 0, truncated: false };
    if (input.target === 'ada' && this.denyFocus) return { outcome: 'exited' as const, started: true, released: true, exitCode: 1,
      stdout: JSON.stringify({ error: 'Windows did not grant Ada foreground focus.', effectMayHaveOccurred: false, focusMayHaveChanged: true }), stderr: '', outputBytes: 0, truncated: false };
    const value = input.action === 'observe' ? {
      observation: { window: 'fake', focusedControl: 'control', pid: 123, processStartedAt: '2026-10-15T00:00:00Z', title: 'Fake target', observedAt: new Date().toISOString(), dpi: 96, bounds: { left: 0, top: 0, right: 400, bottom: 300 } },
      png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1sAAAAASUVORK5CYII=', scope: 'foreground-window-screen-rectangle',
    } : { accepted: true, goalVerified: false };
    return { outcome: 'exited' as const, started: true, released: true, exitCode: 0, stdout: JSON.stringify(value), stderr: '', outputBytes: 0, truncated: false };
  }
}

test('scroll and key use observed foreground metadata, consume identity, and stop at cancellation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada fake screen input '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const processes = new FakeScreenProcess(), tools = new ScreenTools('fake-helper.exe', processes, undefined, new ScreenActivity({ async render() {} }));
  const signal = new AbortController().signal;
  const execute = (name: string, args: Record<string, unknown>) => tools.execute(persistence, directory, 'fixture', randomUUID(), name, args, signal, async () => true);
  const observe = async (target?: 'foreground' | 'ada') => {
    const capture = await execute('screen_observe', target ? { target, mode: 'interactive' } : { mode: 'interactive' });
    assert.ok(capture.value && typeof capture.value === 'object' && 'observation' in capture.value);
    return capture.value.observation;
  };
  try {
    const id = await observe('ada');
    assert.deepEqual(processes.requests[0], { action: 'observe', target: 'ada', mode: 'interactive', expectedExecutable: join(directory, 'app', 'Ada.exe') });
    await assert.rejects(execute('screen_act', { observation: id, action: 'key', key: 'Alt+F4' }), /available key/);
    const scrolled = await execute('screen_act', { observation: id, action: 'scroll', x: 10, y: 20, deltaY: 3 });
    assert.equal(scrolled.outcome, 'succeeded');
    const { observation, ...request } = processes.requests.find(request => request.action === 'scroll')!;
    assert.deepEqual(request, { action: 'scroll', x: 10, y: 20, deltaY: 3, feedbackVisible: true });
    assert.ok(observation && typeof observation === 'object' && 'window' in observation);
    assert.equal(observation.window, 'fake');
    await assert.rejects(execute('screen_act', { observation: id, action: 'key', key: 'Escape' }), /Observe/);
    const next = await observe();
    assert.deepEqual(processes.requests.at(-1), { action: 'observe', target: 'foreground', mode: 'interactive' });
    assert.equal((await execute('screen_act', { observation: next, action: 'key', key: 'Escape' })).outcome, 'succeeded');
    const inventory = await execute('screen_windows', {});
    assert.ok(inventory.value && typeof inventory.value === 'object' && 'windows' in inventory.value && Array.isArray(inventory.value.windows));
    const selected = inventory.value.windows[0];
    assert.equal(selected.title, 'Fake target'); assert.equal(selected.window, undefined, 'Raw native handles remain internal');
    await execute('screen_observe', { target: 'window', windowId: selected.id });
    const selectionRequest = processes.requests.at(-1)!;
    assert.equal(selectionRequest.target, 'window');
    assert.ok(selectionRequest.selection && typeof selectionRequest.selection === 'object' && 'window' in selectionRequest.selection);
    assert.equal(selectionRequest.selection.window, '9');
    await execute('screen_windows', {});
    await assert.rejects(execute('screen_observe', { target: 'window', windowId: selected.id }), /latest screen_windows/);
    const last = await observe(); await tools.retainOnly(new Set());
    await assert.rejects(execute('screen_act', { observation: last, action: 'scroll', x: 1, y: 1, deltaY: 1 }), /Observe/);
    processes.denyFocus = true;
    const denied = await execute('screen_observe', { target: 'ada' });
    assert.equal(denied.outcome, 'failed', 'A rejected focus request must not strand the task as an uncertain input effect');
    assert.deepEqual(denied.value, { error: 'Windows did not grant Ada foreground focus.', effectMayHaveOccurred: false, focusMayHaveChanged: true });
  } finally {
    await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir()));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
