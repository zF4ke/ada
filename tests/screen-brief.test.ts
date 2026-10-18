import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ScreenTools } from '../apps/server/src/work/screen.ts';
import { WindowsProcess, type ProcessRequest, type ProcessOutcome } from '../apps/server/src/work/process.ts';
import { Persistence } from '../apps/server/src/persistence.ts';

const selection = { window: '11', pid: 22, processStartedAt: '2026-10-18T01:00:00Z', executable: 'C:/Fixture/App.exe', title: 'Target', observedAt: new Date().toISOString(), minimized: false };
const frame = () => ({ observation: { ...selection, focusedControl: '12', observedAt: new Date().toISOString(), dpi: 96, bounds: { left: 0, top: 0, right: 400, bottom: 300 } },
  selection, png: Buffer.from('retained brief fixture').toString('base64'), scope: 'foreground-window-screen-rectangle',
  interaction: { mode: 'brief', restoration: { status: 'returned', focusRestored: true, pointerRestored: true } } });
class BriefDesktop extends WindowsProcess {
  requests: Record<string, unknown>[] = [];
  cancelled?: AbortController;
  cancellationPath?: string;
  override async run(request: ProcessRequest, signal: AbortSignal): Promise<ProcessOutcome> {
    const input = JSON.parse(request.input!.toString()); this.requests.push(input);
    let value: unknown;
    if (input.action === 'windows') value = { windows: [selection] };
    else if (input.action === 'observe') value = frame();
    else if (this.cancelled) {
      this.cancellationPath = input.cancelFile;
      this.cancelled.abort();
      const deadline = Date.now() + 1000;
      while (!await readFile(input.cancelFile).then(() => true, () => false)) {
        assert.ok(Date.now() < deadline, 'Cancellation must reach the helper cooperatively.');
        await new Promise(resolve => setTimeout(resolve, 2));
      }
      assert.equal(signal.aborted, false, 'The owned helper must finish focus restoration before hard cleanup.');
      value = { accepted: true, interaction: frame().interaction };
    } else value = { ...frame(), accepted: true };
    const stdout = JSON.stringify(value);
    return { outcome: 'exited', started: true, released: true, exitCode: 0, stdout, stderr: '', outputBytes: stdout.length, truncated: false };
  }
}
async function fixture(run: (tools: ScreenTools, native: BriefDesktop, persistence: Persistence, execute: (name: string, args: Record<string, unknown>, signal?: AbortSignal, accepted?: (id: string) => Promise<void>) => ReturnType<ScreenTools['execute']>) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'Ada brief screen ')), persistence = new Persistence(join(directory, 'ada.sqlite'));
  await persistence.ready;
  const native = new BriefDesktop();
  const feedback = { async show() { throw new Error('Brief use must not leave a persistent foreground overlay.'); }, async taskState() {}, async retainOnly() {}, async close() {} };
  const tools = new ScreenTools(join(directory, 'AdaScreen.exe'), native, undefined, feedback);
  const execute = (name: string, args: Record<string, unknown>, signal = new AbortController().signal, accepted?: (id: string) => Promise<void>) => tools.execute(persistence, directory, 'task', randomUUID(), name, args, signal, async () => true, accepted);
  try { await run(tools, native, persistence, execute); }
  finally { await tools.close(); await persistence.close(); await rm(directory, { recursive: true, force: true }); }
}

test('brief screen input retains its same-call result after returning focus, without another foreground capture', async () => fixture(async (_tools, native, _persistence, execute) => {
  const inventory = await execute('screen_windows', {});
  const id = (inventory.value as { windows: { id: string }[] }).windows[0]!.id;
  const observed = await execute('screen_observe', { target: 'window', windowId: id, mode: 'brief' });
  const observation = (observed.value as { observation: string }).observation;
  let checkpoint: string | undefined;
  const result = await execute('screen_act', { observation, action: 'click', x: 10, y: 20 }, undefined, async id => { checkpoint = id; });
  assert.equal(result.outcome, 'succeeded');
  const value = result.value as { accepted: boolean; observation: string; capture: { status: string }; interaction: { restoration: { status: string } } };
  assert.equal(value.accepted, true); assert.equal(value.capture.status, 'captured'); assert.ok(checkpoint);
  assert.equal(value.interaction.restoration.status, 'returned');
  assert.notEqual(value.observation, observation);
  assert.deepEqual(native.requests.map(request => request.action), ['windows', 'observe', 'click']);
  assert.equal(native.requests[2]!.mode, 'brief'); assert.equal((native.requests[2]!.selection as typeof selection).window, selection.window);
  await assert.rejects(execute('screen_act', { observation, action: 'click', x: 10, y: 20 }), /Observe the screen again/);
}));

test('cancelling brief input lets native cleanup return and retains acceptance without replay', async () => fixture(async (_tools, native, _persistence, execute) => {
  const observed = await execute('screen_observe', { target: 'foreground', mode: 'brief' });
  const controller = new AbortController(); native.cancelled = controller;
  let checkpointed = false;
  const result = await execute('screen_act', { observation: (observed.value as { observation: string }).observation, action: 'type', text: 'hello' }, controller.signal, async () => { checkpointed = true; });
  assert.equal(result.outcome, 'succeeded'); assert.equal(checkpointed, true);
  const value = result.value as { accepted: boolean; capture: { status: string }; interaction: { restoration: { status: string } } };
  assert.equal(value.accepted, true); assert.equal(value.capture.status, 'unavailable'); assert.equal(value.interaction.restoration.status, 'returned');
  assert.equal(native.requests.length, 2);
  assert.ok(native.cancellationPath);
  assert.equal(await readFile(native.cancellationPath!).then(() => true, () => false), false);
}));
