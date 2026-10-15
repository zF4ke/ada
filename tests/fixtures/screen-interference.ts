/** Ordinary keyboard traffic makes an interactive qualification inconclusive. */
export type FixtureKeyEvent = { kind?: string; key?: string; control?: boolean };
export function unexpectedFixtureKeys(events: FixtureKeyEvent[], expectSelectAll = false): FixtureKeyEvent[] {
  const ordinary = events.filter(event => (event.kind === 'keyDown' || event.kind === 'keyUp') && event.key !== 'Packet');
  const chord = expectSelectAll ? [
    { kind: 'keyDown', key: 'ControlKey', control: true },
    { kind: 'keyDown', key: 'A', control: true },
    { kind: 'keyUp', key: 'A', control: true },
    { kind: 'keyUp', key: 'ControlKey', control: false },
  ] : [];
  return ordinary.filter((event, index) => {
    const expected = chord[index];
    const key = event.key === 'LControlKey' ? 'ControlKey' : event.key;
    return !expected || event.kind !== expected.kind || key !== expected.key || event.control !== expected.control;
  });
}
