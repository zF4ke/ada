import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackgroundTools, backgroundTool } from '../apps/server/src/work/background-tools.ts';
import { BackgroundWorkspace } from '../apps/server/src/work/background-workspace.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';

test('private workspace tools scope windows to their task, retain images, and never replay failed input', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada background tools ')), task = 'fixture-task';
  const database = new Persistence(join(root, 'ada.sqlite')); await database.ready;
  const calls: string[] = []; let closed = 0, failInput = false;
  class FixtureWorker extends BackgroundWorkspace {
    override async request(operation: string) {
      calls.push(operation);
      if (operation === 'act' && failInput) throw new Error('Dispatch confirmation lost.');
      return { workspace: 'AdaWorkspace_fixture', value: operation === 'capture' ? { observation: 'frame-fixture', target: { window: '42' }, observedAt: new Date().toISOString(), scope: 'private-workspace-window', png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' } : { accepted: operation === 'act', goalVerified: false } };
    }
    override async launch() { calls.push('launch'); return { workspace: 'AdaWorkspace_fixture', value: { launched: true, pid: 42 } }; }
    override async close() { closed++; }
  }
  const tools = new BackgroundTools(root, () => new FixtureWorker());
  try {
    const path = join(root, 'workspaces', task); await mkdir(path, { recursive: true }); const executable = join(path, 'Fixture.exe'); await writeFile(executable, 'Never executed.');
    const signal = new AbortController().signal, authorize = async () => true;
    const launch = await tools.execute(database, task, { action: 'launch', executable, arguments: [], cwd: path }, signal, authorize);
    assert.equal(launch.outcome, 'succeeded');
    await assert.rejects(() => tools.execute(database, 'other-task', { action: 'windows', workspace: 'AdaWorkspace_fixture' }, signal, authorize), /Launch.*first/);
    const args = { workspace: 'AdaWorkspace_fixture', window: '42' };
    const observed = await tools.execute(database, task, { ...args, action: 'observe' }, signal, authorize);
    assert.ok((observed.value as { image?: unknown }).image);
    failInput = true;
    const failed = await tools.execute(database, task, { ...args, action: 'input', observation: 'frame-fixture', input: 'click', x: 10, y: 10 }, signal, authorize);
    assert.equal(failed.outcome, 'uncertain'); assert.equal(calls.filter(value => value === 'act').length, 1);
    assert.match(JSON.stringify(failed.value), /Inspect current state/);
    await tools.retain(new Set()); assert.equal(closed, 1);
    await assert.rejects(() => tools.execute(database, task, { ...args, action: 'windows' }, signal, authorize), /Launch.*first/);
    const outside = join(root, 'Unqualified.exe'); await writeFile(outside, 'Never executed.');
    await assert.rejects(() => tools.execute(database, task, { action: 'launch', executable: outside, arguments: [], cwd: root }, signal, authorize), /no qualified private launcher/);
  } finally { await tools.close(); await database.close(); await rm(root, { recursive: true, force: true }); }
});

test('background admission permits concurrent owner desktop use and serializes only its own workspace', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada background admission ')), tools = new LocalTools(root);
  try {
    assert.equal(backgroundTool.function.name, 'background_workspace');
    assert.deepEqual(await tools.prepare('task-one', 'background_workspace', { action: 'windows' }), [{ key: 'local', mode: 'read' }, { key: 'background/task-one', mode: 'write' }]);
    assert.deepEqual(await tools.prepare('task-two', 'background_workspace', { action: 'windows' }), [{ key: 'local', mode: 'read' }, { key: 'background/task-two', mode: 'write' }]);
  } finally { await tools.close(); await rm(root, { recursive: true, force: true }); }
});
