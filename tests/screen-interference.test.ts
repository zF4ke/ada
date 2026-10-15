import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unexpectedFixtureKeys } from './fixtures/screen-interference.ts';

test('interactive screen qualification distinguishes Unicode packets from ordinary concurrent keys', () => {
  const packets = [{ kind: 'keyDown', key: 'Packet', control: false }, { kind: 'keyUp', key: 'Packet', control: false }];
  assert.deepEqual(unexpectedFixtureKeys(packets), []);
  const typed = { kind: 'keyDown', key: 'I', control: false };
  assert.deepEqual(unexpectedFixtureKeys([...packets, typed]), [typed]);
  const orphan = { kind: 'keyUp', key: 'Space', control: false };
  assert.deepEqual(unexpectedFixtureKeys([orphan]), [orphan]);
});

test('interactive screen qualification accepts only the planned Ctrl+A sequence and its in-flight prefix', () => {
  const chord = [
    { kind: 'keyDown', key: 'ControlKey', control: true },
    { kind: 'keyDown', key: 'A', control: true },
    { kind: 'keyUp', key: 'A', control: true },
    { kind: 'keyUp', key: 'ControlKey', control: false },
  ];
  assert.deepEqual(unexpectedFixtureKeys(chord, true), []);
  assert.deepEqual(unexpectedFixtureKeys(chord.slice(0, 2), true), []);
  assert.equal(unexpectedFixtureKeys(chord, false).length, 4);
  assert.equal(unexpectedFixtureKeys([{ kind: 'keyDown', key: 'A', control: false }], true).length, 1);
  assert.equal(unexpectedFixtureKeys([...chord, { kind: 'keyDown', key: 'N', control: false }], true).length, 1);
});
