import { test } from 'node:test';
import assert from 'node:assert/strict';
import { desktopRole, roleArguments, roleStatus } from '../apps/desktop/src/launch-role.ts';

test('engine replacements retain explicit launch roles even when client installation choices differ', () => {
  for (const clientInstalled of [true, false]) {
    assert.equal(desktopRole(['--ada-server-manager', '--ada-engine-desktop', 'handoff', 'nonce'], clientInstalled), 'manager');
    assert.equal(desktopRole(['--ada-server-start', '--ada-engine-desktop', 'handoff', 'nonce'], clientInstalled), 'server-start');
    for (const role of ['manager', 'server-start'] as const) assert.equal(desktopRole([...roleArguments(role), '--ada-engine-desktop-fallback'], clientInstalled), role);
  }
  assert.equal(desktopRole([], true), 'client'); assert.equal(desktopRole([], false), 'manager');
  assert.equal(desktopRole(['--ada-server-manager', '--ada-server-start'], true), 'server-start');
  assert.equal(new Set(['client', 'manager', 'server-start'].map(role => roleStatus(role as 'client' | 'manager' | 'server-start'))).size, 3, 'Concurrent roles must have separate failure and readiness receipts.');
});
