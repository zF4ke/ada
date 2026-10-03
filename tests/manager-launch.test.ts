import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchManagerWindow, serveManagerWindow } from '../apps/desktop/src/manager-launch.ts';

test('a loaded manager is shown again without starting another executable', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-manager-focus-'));
  let focused = 0;
  const close = await serveManagerWindow(directory, () => focused++);
  try {
    await launchManagerWindow({ directory, executable: join(directory, 'absent.exe'), packaged: true, appPath: directory });
    await launchManagerWindow({ directory, executable: join(directory, 'absent.exe'), packaged: true, appPath: directory });
    assert.equal(focused, 2);
  } finally { close(); await rm(directory, { recursive: true, force: true }); }
});

test('a manager for another home cannot acknowledge this launch', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-manager-home-'));
  const other = await mkdtemp(join(tmpdir(), 'ada-manager-other-'));
  let focused = false;
  const close = await serveManagerWindow(other, () => { focused = true; });
  try {
    await assert.rejects(launchManagerWindow({ directory, executable: join(directory, 'absent.exe'), packaged: true, appPath: directory }), /could not start/);
    assert.equal(focused, false);
  } finally { close(); await Promise.all([directory, other].map(path => rm(path, { recursive: true, force: true }))); }
});

test('starting a process without a loaded manager reports a bounded failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ada-manager-unready-'));
  try {
    await assert.rejects(launchManagerWindow({ directory, executable: process.execPath, packaged: false, appPath: directory, timeoutMs: 150 }), /did not finish opening/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
