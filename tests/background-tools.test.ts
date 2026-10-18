import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BackgroundTools, backgroundTool } from '../apps/server/src/work/background-tools.ts';
import { BackgroundWorkspace } from '../apps/server/src/work/background-workspace.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { LocalTools } from '../apps/server/src/work/tools.ts';
import { ScreenWindowSelections } from '../apps/server/src/work/screen-windows.ts';

test('private VS Code launches isolate profiles and reject session overrides before launch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada Code launch ')), calls: Record<string, unknown>[] = [];
  class Worker extends BackgroundWorkspace {
    override async request(_operation: string, args: Record<string, unknown> = {}) { calls.push(args); return { workspace: 'AdaWorkspace_fixture', value: {} }; }
  }
  const worker = new Worker();
  try {
    for (const value of ['--user-data-dir=owner', '--extensions-dir', '--profile=owner', '--reuse-window', '-r'])
      await assert.rejects(() => worker.launch(join(root, 'Code.exe'), [value], root, root), /new VS Code profile/);
    assert.equal(calls.length, 0);
    await worker.launch(join(root, 'Code.exe'), ['fixture.txt'], root, root);
    await worker.launch(join(root, 'Code.exe'), ['fixture.txt'], root, root);
    const first = calls[0]!.arguments as string[], second = calls[1]!.arguments as string[];
    assert.notEqual(first[0], second[0]);
    assert.ok(first.includes('--disable-extensions') && first.includes('--new-window'));
    const profile = first.find(value => value.startsWith('--user-data-dir='))!.slice('--user-data-dir='.length);
    assert.ok(profile.startsWith(root));
    const settings = JSON.parse(await readFile(join(profile, 'User/settings.json'), 'utf8'));
    assert.equal(settings['update.mode'], 'none');
    assert.equal(settings['chat.disableAIFeatures'], true);
  } finally { await worker.close(); await rm(root, { recursive: true, force: true }); }
});

test('accepted background input falls back to fresh accessibility state when pixels are unavailable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada background capture recovery ')), task = 'fixture';
  const persistence = new Persistence(join(root, 'ada.sqlite')); await persistence.ready;
  const calls: string[] = [];
  class Worker extends BackgroundWorkspace {
    override async request(operation: string) {
      calls.push(operation);
      if (operation === 'capture') throw new Error('This app does not render through PrintWindow.');
      return { workspace: 'AdaExisting_fixture', value: operation === 'inspect' ? { observation: 'fresh-controls', controls: [{ name: 'Result', state: { value: 'Saved' } }] } : { accepted: true } };
    }
    override async close() {}
  }
  const tools = new BackgroundTools(root, () => new Worker(), () => ({ window: '11', pid: 22, processStartedAt: new Date().toISOString(), executable: 'C:/Fixture.exe', title: 'Fixture', observedAt: new Date().toISOString(), minimized: false }));
  try {
    const signal = new AbortController().signal;
    await tools.execute(persistence, task, { action: 'attach', windowId: 'selected' }, signal, async () => true);
    const result = await tools.execute(persistence, task, { action: 'input', workspace: 'AdaExisting_fixture', window: '11', observation: 'previous', input: 'invoke', control: 'button' }, signal, async () => true);
    assert.equal(result.outcome, 'succeeded');
    const value = result.value as { capture: string; accepted: boolean; observation: string; controls: { state: { value: string } }[] };
    assert.equal(value.accepted, true); assert.equal(value.capture, 'unavailable'); assert.equal(value.observation, 'fresh-controls');
    assert.equal(value.controls[0]!.state.value, 'Saved');
    assert.deepEqual(calls, ['attach', 'act', 'capture', 'inspect'], 'No input is repeated to obtain observation evidence.');
  } finally { await tools.close(); await persistence.close(); await rm(root, { recursive: true, force: true }); }
});

test('an existing selected app can attach without launching or taking ownership of its process', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada existing background ')), task = 'fixture-existing';
  const database = new Persistence(join(root, 'ada.sqlite')); await database.ready;
  const selections = new ScreenWindowSelections(), calls: { operation: string; args: Record<string, unknown> }[] = [];
  const window = { window: '42', pid: 123, processStartedAt: new Date().toISOString(), executable: 'C:/fixture/App.exe', title: 'Already open', observedAt: new Date().toISOString(), minimized: false };
  const [selected] = selections.replace(task, [window]);
  class ExistingWorker extends BackgroundWorkspace {
    override async request(operation: string, args: Record<string, unknown> = {}) { calls.push({ operation, args }); return { workspace: 'AdaExisting_fixture', value: { attached: true, ownsApplication: false } }; }
    override async close() { calls.push({ operation: 'detach', args: {} }); }
  }
  const tools = new BackgroundTools(root, () => new ExistingWorker(), (task, id) => selections.get(task, id));
  try {
    const application = [{ key: `application/${window.pid}/${window.processStartedAt}`, mode: 'write' }];
    assert.deepEqual(tools.resources(task, { action: 'attach', windowId: selected!.id }), application);
    await assert.rejects(() => tools.execute(database, 'other-task', { action: 'attach', windowId: selected!.id }, new AbortController().signal, async () => true), /latest screen_windows/);
    const result = await tools.execute(database, task, { action: 'attach', windowId: selected!.id }, new AbortController().signal, async () => true);
    assert.equal(result.outcome, 'succeeded');
    assert.ok(calls.some(call => call.operation === 'attach' && call.args.window === '42' && call.args.pid === 123));
    assert.ok(!calls.some(call => call.operation === 'launch'));
    assert.deepEqual(tools.resources(task, { action: 'input' }), application);
    await tools.closeTask(task); assert.equal(calls.at(-1)?.operation, 'detach');
    assert.deepEqual(tools.resources(task, { action: 'input' }), []);
  } finally { await tools.close(); await database.close(); await rm(root, { recursive: true, force: true }); }
});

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
    assert.deepEqual(await tools.prepare('task-one', 'screen_observe', { target: 'foreground', mode: 'brief' }), [{ key: 'local', mode: 'write' }]);
  } finally { await tools.close(); await rm(root, { recursive: true, force: true }); }
});
