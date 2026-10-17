import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolve, join } from 'node:path';
import { NativeScreenIndicator, ScreenActivity } from '../../apps/server/src/work/screen-feedback.ts';

type Probe = { window: string; pid: number; visible: boolean; enabled: boolean; flags: number; affinity: number; foreground: string; pointer: { x: number; y: number }; intercepts: boolean; border: boolean };
const run = promisify(execFile);
const probe = async (): Promise<Probe> => JSON.parse((await run(resolve('artifacts/ControlIndicatorCheck.exe'), ['--probe'], { windowsHide: true })).stdout);
async function main() {
const before = await probe();
assert.equal(before.window, '0', 'The private fixture desktop must not contain another indicator.');
const activity = new ScreenActivity(new NativeScreenIndicator(join(__dirname, 'AdaScreen.exe')));
const bounds = { left: 0, top: 0, right: 640, bottom: 480 };
try {
  await activity.show('fixture', { phase: 'thinking', bounds });
  const first = await probe();
  assert.equal(first.visible, true); assert.equal(first.enabled, false);
  assert.equal(first.flags & 0x08080020, 0x08080020);
  assert.equal(first.affinity, 0x11); assert.equal(first.border, true);
  await new Promise(resolve => setTimeout(resolve, 500));
  await activity.show('fixture', { phase: 'acting', bounds, point: { x: 120, y: 120 } });
  const action = await probe();
  assert.equal(action.window, first.window, 'The same overlay must survive the model gap.');
  assert.equal(action.intercepts, false); assert.deepEqual(action.pointer, before.pointer); assert.equal(action.foreground, before.foreground);
  await activity.taskState('fixture', true, true);
  const waiting = await probe(); assert.equal(waiting.window, first.window); assert.equal(waiting.border, false);
  // This is the helper created by this private fixture, never an owner process.
  process.kill(first.pid);
  await new Promise(resolve => setTimeout(resolve, 150));
  await activity.show('fixture', { phase: 'thinking', bounds });
  assert.notEqual((await probe()).pid, first.pid);
} finally { await activity.close(); }
assert.equal((await probe()).window, '0');
console.log('Real owned indicator protocol kept one overlay across actions, preserved pointer and focus, showed quiet waiting, recovered helper loss and closed on EOF.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
