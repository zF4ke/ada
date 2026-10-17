import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScreenTools } from '../apps/server/src/work/screen.ts';
import { WindowsProcess, type ProcessRequest, type ProcessOutcome } from '../apps/server/src/work/process.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import type { ScreenFeedback, ScreenFeedbackView } from '../apps/server/src/work/screen-feedback.ts';

class Feedback implements ScreenFeedback {
  visible: ScreenFeedbackView | undefined;
  history: ScreenFeedbackView[] = [];
  failure = false;
  async show(_taskId: string, view: ScreenFeedbackView) { if (this.failure) throw new Error('Indicator unavailable'); this.visible = view; this.history.push(view); }
  async taskState(_taskId: string, running: boolean, waiting: boolean) { if (!running) this.visible = undefined; else if (waiting && this.visible) this.visible = { ...this.visible, phase: 'waiting' }; }
  async retainOnly(ids: Set<string>) { if (!ids.has('task')) this.visible = undefined; }
  async close() { this.visible = undefined; }
}

class Desktop extends WindowsProcess {
  requests: Record<string, unknown>[] = [];
  foreground = 'owner-editor'; pointer = { x: 42, y: 80 }; stateToken = 'editor-held';
  refusal: string | undefined;
  bounds = { left: -900, top: -200, right: -100, bottom: 400 };
  async run(request: ProcessRequest): Promise<ProcessOutcome> {
    const input = JSON.parse(request.input!.toString()) as Record<string, unknown>; this.requests.push(input);
    let result: Record<string, unknown>;
    if (input.action === 'state') result = { stateToken: this.stateToken };
    else if (input.action === 'observe' && this.refusal) result = { error: this.refusal, stateToken: this.stateToken, effectMayHaveOccurred: false };
    else if (input.action === 'observe' && input.target === 'ada' && input.mode !== 'interactive') result = {
      error: 'The selected window is not foreground. Live verification is deferred.', deferred: true, stateToken: this.stateToken, effectMayHaveOccurred: false, focusMayHaveChanged: false,
    };
    else if (input.action === 'observe') {
      if (input.target === 'ada') this.foreground = 'ada';
      result = { observation: { window: '1', focusedControl: '2', pid: 3, processStartedAt: '2026-10-15T01:00:00Z',
        title: this.foreground, observedAt: new Date().toISOString(), dpi: 96, bounds: this.bounds }, png: Buffer.from('fixture').toString('base64'), scope: 'foreground-window-screen-rectangle' };
    } else result = { accepted: true };
    const stdout = JSON.stringify(result);
    return { outcome: 'exited', started: true, released: true, exitCode: result.error ? 1 : 0, stdout, stderr: '', outputBytes: stdout.length, truncated: false };
  }
}
async function fixture(run: (tools: ScreenTools, native: Desktop, execute: (name: string, args?: Record<string, unknown>, authorize?: () => Promise<boolean>) => ReturnType<ScreenTools['execute']>, feedback: Feedback) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada passive screen '));
  const persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const native = new Desktop(), feedback = new Feedback(), tools = new ScreenTools('fixture.exe', native, undefined, feedback);
  let attempt = 0;
  try { await run(tools, native, (name, args = {}, authorize = async () => true) => tools.execute(persistence, directory, 'task', `attempt-${++attempt}`, name, args, new AbortController().signal, authorize), feedback); }
  finally { await persistence.close(); await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
}

test('computer-use feedback remains visible between capture and the next action', async () => fixture(async (_tools, _native, execute, feedback) => {
  const capture = await execute('screen_observe', { mode: 'interactive' });
  assert.equal(feedback.visible?.phase, 'thinking', 'Computer-use glow disappeared before the model could choose its next action.');
  await new Promise(resolve => setTimeout(resolve, 180));
  assert.equal(feedback.visible?.phase, 'thinking');
  await execute('screen_act', { observation: (capture.value as { observation: string }).observation, action: 'click', x: 30, y: 40 });
  assert.equal(feedback.visible?.phase, 'thinking');
  assert.deepEqual(feedback.history.find(view => view.phase === 'acting')?.point, { x: -870, y: -160 });
}));

test('input waits for visible feedback and cannot run when the overlay fails', async () => fixture(async (_tools, native, execute, feedback) => {
  const capture = await execute('screen_observe', { mode: 'interactive' });
  feedback.failure = true;
  await assert.rejects(execute('screen_act', { observation: (capture.value as { observation: string }).observation, action: 'click', x: 30, y: 40 }), /Indicator unavailable/);
  assert.equal(native.requests.some(request => request.action === 'click'), false);
}));

test('waiting quiets the feedback and task removal clears it', async () => fixture(async (tools, _native, execute, feedback) => {
  await execute('screen_observe', { mode: 'interactive' });
  await tools.taskState('task', true, true);
  assert.equal(feedback.visible?.phase, 'waiting');
  await tools.retainOnly(new Set());
  assert.equal(feedback.visible, undefined);
}));

test('ordinary named-target verification is passive and leaves foreground and pointer untouched', async () => fixture(async (_tools, native, execute) => {
  const result = await execute('screen_observe', { target: 'ada' });
  assert.equal(native.requests[0]!.mode, 'passive');
  assert.equal((result.value as { deferred?: boolean }).deferred, true);
  assert.equal(native.foreground, 'owner-editor'); assert.deepEqual(native.pointer, { x: 42, y: 80 });
}));

test('passive screenshots cannot authorize input, while explicit interactive observations retain input', async () => fixture(async (_tools, native, execute) => {
  const passive = await execute('screen_observe');
  const observation = (passive.value as { observation: string }).observation;
  await assert.rejects(execute('screen_act', { observation, action: 'click', x: 1, y: 1 }), /interactive/);
  assert.equal(native.requests.filter(request => request.action === 'click').length, 0);
  const active = await execute('screen_observe', { target: 'ada', mode: 'interactive' });
  assert.equal((await execute('screen_act', { observation: (active.value as { observation: string }).observation, action: 'click', x: 1, y: 1 })).outcome, 'succeeded');
}));

test('stable held-input refusal defers equivalent captures until desktop state changes', async () => fixture(async (_tools, native, execute) => {
  native.refusal = 'An input button or modifier is held. Wait for the owner.';
  await execute('screen_observe', { mode: 'interactive' });
  const second = await execute('screen_observe', { mode: 'interactive' });
  await execute('screen_observe', { mode: 'interactive', includeAccessibility: true });
  assert.equal(native.requests.filter(request => request.action === 'observe').length, 1);
  assert.equal((second.value as { deferred?: boolean }).deferred, true);
  native.stateToken = 'editor-released'; native.refusal = undefined;
  assert.equal((await execute('screen_observe', { mode: 'interactive' })).outcome, 'succeeded');
  assert.equal(native.requests.filter(request => request.action === 'observe').length, 2);
}));

test('owner response permits one new attempt but stop authorization prevents even a state probe', async () => fixture(async (tools, native, execute) => {
  native.refusal = 'Windows did not grant foreground focus.';
  await execute('screen_observe', { target: 'ada', mode: 'interactive' });
  await execute('screen_observe', { target: 'ada', mode: 'interactive' });
  assert.equal(native.requests.filter(request => request.action === 'observe').length, 1);
  tools.ownerResponded('task');
  await execute('screen_observe', { target: 'ada', mode: 'interactive' });
  assert.equal(native.requests.filter(request => request.action === 'observe').length, 2);
  const count = native.requests.length;
  assert.equal((await execute('screen_observe', { target: 'ada' }, async () => false)).outcome, 'cancelled');
  assert.equal(native.requests.length, count);
}));
