import { test } from 'node:test';
import assert from 'node:assert/strict';
import { playAlertSound } from '../apps/desktop/src/renderer/alert-sound.ts';

test('concurrent alert bursts share one sound and later alerts still play at the configured volume', async () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'AudioContext');
  const notes: number[] = [], gains: number[] = [];
  const clock = { time: 0, fail: false };
  class FakeAudioContext {
    get currentTime() { return clock.time; }
    destination = {};
    async resume() { if (clock.fail) throw new Error('Audio unavailable'); }
    createOscillator() {
      const frequency = { value: 0 };
      return { frequency, type: '', connect() {}, disconnect() {}, start() { notes.push(frequency.value); }, stop() {} };
    }
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime(value: number) { gains.push(value); }, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} };
    }
  }
  Object.defineProperty(globalThis, 'AudioContext', { value: FakeAudioContext, configurable: true });
  try {
    await Promise.all(Array.from({ length: 30 }, () => playAlertSound('chime', 50)));
    assert.deepEqual(notes, [660, 880]); assert.deepEqual(gains, [.09, .09]);
    clock.time = .2; await playAlertSound('pulse', 100); assert.equal(notes.length, 2);
    clock.time = .4; await playAlertSound('pulse', 25); assert.deepEqual(notes, [660, 880, 440, 440]);
    assert.deepEqual(gains.slice(2), [.045, .045]);
    clock.time = 1; await playAlertSound('none', 100); await playAlertSound('chime', 0); assert.equal(notes.length, 4);
    clock.fail = true; await assert.rejects(playAlertSound('chime', 50), /Audio unavailable/);
    clock.fail = false; await playAlertSound('chime', 50); assert.equal(notes.length, 6);
    clock.time = 2; await playAlertSound('reminder', 50);
    assert.deepEqual(notes.slice(6), [784, 1047, 1319, 784, 1047, 1319]); assert.deepEqual(gains.slice(-6), Array(6).fill(.16));
    clock.time = 3.9; await playAlertSound('chime', 50); assert.equal(notes.length, 12);
    clock.time = 4.1; await playAlertSound('chime', 50); assert.equal(notes.length, 14);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'AudioContext', previous);
    else Reflect.deleteProperty(globalThis, 'AudioContext');
  }
});
