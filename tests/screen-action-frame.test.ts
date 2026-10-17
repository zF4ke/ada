import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScreenTools } from '../apps/server/src/work/screen.ts';
import { ScreenActivity } from '../apps/server/src/work/screen-feedback.ts';
import { WindowsProcess, type ProcessRequest, type ProcessOutcome } from '../apps/server/src/work/process.ts';
import { Persistence } from '../apps/server/src/persistence.ts';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aK1sAAAAASUVORK5CYII=';
class Desktop extends WindowsProcess {
  requests: Record<string, unknown>[] = [];
  captureFailure: 'refused' | 'disconnect' | 'identity' | 'stale' | 'timeout' | undefined;
  afterInput?: () => void;
  afterAction?: () => void;
  async run(request: ProcessRequest, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ProcessOutcome> {
    assert.equal(await authorize(), true);
    const input = JSON.parse(request.input!.toString()); this.requests.push(input);
    if (input.afterInput) {
      this.afterInput?.();
      if (this.captureFailure === 'disconnect') return { outcome: 'uncertain', started: true, released: false, exitCode: null, stdout: '', stderr: '', outputBytes: 0, truncated: false };
      if (this.captureFailure === 'timeout') { await new Promise<void>(done => signal.addEventListener('abort', () => done(), { once: true })); }
    }
    if (input.action !== 'observe') this.afterAction?.();
    const failed = input.afterInput && ['refused', 'timeout'].includes(this.captureFailure ?? '');
    const value = failed ? { error: 'Capture unavailable', effectMayHaveOccurred: false } : input.action === 'observe' ? {
      observation: { window: input.afterInput && this.captureFailure === 'identity' ? 'other' : '1', focusedControl: '2', pid: 3,
        processStartedAt: '2026-10-17T00:00:00Z', title: 'Fixture', observedAt: input.afterInput && this.captureFailure === 'stale' ? '2000-01-01T00:00:00Z' : new Date().toISOString(), dpi: 96,
        bounds: { left: 0, top: 0, right: 400, bottom: 300 } }, png, scope: 'foreground-window-screen-rectangle',
    } : { accepted: true, effectMayHaveOccurred: true, goalVerified: false };
    return { outcome: 'exited', started: true, released: true, exitCode: failed ? 1 : 0, stdout: JSON.stringify(value), stderr: '', outputBytes: 0, truncated: false };
  }
}
async function fixture(run: (tools: ScreenTools, desktop: Desktop, execute: (name: string, args?: Record<string, unknown>) => ReturnType<ScreenTools['execute']>, receipts: string[], controller: AbortController, persistence: Persistence) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada action frame ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const desktop = new Desktop(), tools = new ScreenTools('fixture.exe', desktop, undefined, new ScreenActivity({ async render() {} }));
  const receipts: string[] = [], controller = new AbortController();
  try {
    await run(tools, desktop, (name, args = {}) => tools.execute(persistence, directory, 'task', randomUUID(), name, args, controller.signal, async () => !controller.signal.aborted,
      async id => { receipts.push(id); }), receipts, controller, persistence);
  } finally { await tools.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
}
test('accepted input returns retained fresh pixels and a distinct usable observation without another model decision', async () => fixture(async (_tools, desktop, execute, receipts, _controller, persistence) => {
  const first = (await execute('screen_observe', { mode: 'interactive' })).value as { observation: string };
  desktop.afterInput = () => assert.equal(receipts.length, 1, 'Acceptance must be durable before capture starts');
  const acted = await execute('screen_act', { observation: first.observation, action: 'click', x: 10, y: 20 });
  const next = acted.value as { accepted: boolean; observation: string; image: { recordId: string }; goalVerified: boolean; capture: { status: string } };
  assert.equal(acted.outcome, 'succeeded'); assert.equal(next.accepted, true); assert.equal(next.goalVerified, false);
  assert.equal(next.capture.status, 'captured'); assert.ok(next.image); assert.notEqual(next.observation, first.observation);
  assert.equal((await persistence.knowledge('inspect', next.image.recordId))?.content.kind, 'asset');
  assert.equal(desktop.requests.at(-1)!.mode, 'passive'); assert.ok(desktop.requests.at(-1)!.afterInput);
  await assert.rejects(execute('screen_act', { observation: first.observation, action: 'click', x: 1, y: 1 }), /Observe/);
  desktop.afterInput = undefined;
  assert.equal((await execute('screen_act', { observation: next.observation, action: 'type', text: 'fixture' })).outcome, 'succeeded');
  assert.equal(desktop.requests.filter(request => request.action !== 'observe').length, 2);
}));
for (const failure of ['refused', 'disconnect', 'identity', 'stale', 'timeout'] as const) test(`post-input ${failure} preserves acceptance and cannot reuse the consumed observation`, async () => fixture(async (_tools, desktop, execute, receipts) => {
  const first = (await execute('screen_observe', { mode: 'interactive' })).value as { observation: string };
  desktop.captureFailure = failure;
  const acted = await execute('screen_act', { observation: first.observation, action: 'click', x: 1, y: 1 });
  const value = acted.value as { accepted: boolean; observation?: string; image?: unknown; capture: { status: string } };
  assert.equal(value.accepted, true); assert.equal(value.observation, undefined); assert.equal(value.image, undefined);
  assert.equal(value.capture.status, 'unavailable'); assert.equal(receipts.length, 1);
  assert.equal(acted.released, failure !== 'disconnect');
  await assert.rejects(execute('screen_act', { observation: first.observation, action: 'click', x: 1, y: 1 }), /Observe/);
  assert.equal(desktop.requests.filter(request => request.action === 'click').length, 1);
}));
test('Stop between acceptance and capture preserves the receipt and issues no capture or input replay', async () => fixture(async (tools, desktop, _execute, _receipts, controller, persistence) => {
  const directory = persistence.dataDirectory;
  const initial = await tools.execute(persistence, directory, 'task', randomUUID(), 'screen_observe', { mode: 'interactive' }, controller.signal, async () => true);
  const acted = await tools.execute(persistence, directory, 'task', randomUUID(), 'screen_act', { observation: (initial.value as { observation: string }).observation, action: 'click', x: 1, y: 1 }, controller.signal, async () => true, async () => { controller.abort(); });
  assert.equal((acted.value as { accepted: boolean }).accepted, true);
  assert.equal(desktop.requests.length, 2); assert.equal(acted.released, true);
}));
test('recovery checks only capture cleanup and never launches or replays accepted input', async () => {
  class Recovery extends WindowsProcess {
    released = false;
    checked: string[] = [];
    override async probeReleased(id: string) { this.checked.push(id); return this.released; }
    override async run(): Promise<ProcessOutcome> { throw new Error('Recovery must not dispatch input or capture.'); }
  }
  const processes = new Recovery(), tools = new ScreenTools('fixture.exe', processes, undefined, new ScreenActivity({ async render() {} }));
  const captureId = randomUUID(), receipt = { accepted: true, goalVerified: false, capture: { status: 'pending', attemptId: captureId } };
  assert.equal((await tools.recover(receipt))?.released, false);
  processes.released = true;
  const recovered = await tools.recover(receipt);
  assert.equal(recovered?.outcome, 'succeeded'); assert.equal(recovered?.released, true);
  assert.equal((recovered?.value as { accepted: boolean }).accepted, true);
  assert.deepEqual(processes.checked, [captureId, captureId]);
  assert.equal(await tools.recover(null), undefined);
});
test('Pause invalidates the next observation returned by an accepted action', async () => fixture(async (tools, _desktop, execute) => {
  const initial = (await execute('screen_observe', { mode: 'interactive' })).value as { observation: string };
  const next = (await execute('screen_act', { observation: initial.observation, action: 'click', x: 1, y: 1 })).value as { observation: string };
  await tools.taskState('task', false, false);
  await assert.rejects(execute('screen_act', { observation: next.observation, action: 'click', x: 1, y: 1 }), /Observe/);
}));
test('failed feedback cleanup after Stop cannot discard accepted input', async () => fixture(async (_tools, desktop, _execute, _receipts, controller, persistence) => {
  const tools = new ScreenTools('fixture.exe', desktop, undefined, { async show() {}, async taskState() { throw new Error('Feedback disconnected'); }, async retainOnly() {}, async close() {} });
  const first = await tools.execute(persistence, persistence.dataDirectory, 'task', randomUUID(), 'screen_observe', { mode: 'interactive' }, controller.signal, async () => true);
  desktop.afterAction = () => controller.abort(); let receipt = false;
  const result = await tools.execute(persistence, persistence.dataDirectory, 'task', randomUUID(), 'screen_act', { observation: (first.value as { observation: string }).observation, action: 'click', x: 1, y: 1 }, controller.signal, async () => true, async () => { receipt = true; });
  assert.equal(receipt, true); assert.equal((result.value as { accepted: boolean }).accepted, true); assert.equal(desktop.requests.length, 2);
}));
