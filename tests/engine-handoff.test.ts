import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawn, type ChildProcess } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, basename, resolve, join } from 'node:path';
import { EngineState } from '../apps/server/src/self-change/engine-state.ts';
import { EngineHandoffWorker, coordinatorPresent, engineDelay, type EngineReady } from '../apps/server/src/self-change/engine-handoff.ts';
import { startServer } from '../apps/server/src/http.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { RuntimeReleases, type RuntimeMetadata } from '../apps/server/src/self-change/releases.ts';
import { PluginSelections } from '../packages/plugins/src/state.ts';

for (const fail of [false, true]) test(`standalone engine handoff ${fail ? 'recovers a failed startup once' : 'resumes the actual server'} without overlapping coordinators`, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada engine handoff ')), state = new EngineState(directory), id = randomUUID();
  let ready: EngineReady | null = null;
  let old: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    old = await startServer(directory, { suspended: true });
    const input = { version: 1, conversationId: 'main', commandId: randomUUID(), content: 'Keep this owner input across engine changes.' };
    await old.resumeRuntime();
    const posted = await fetch(`http://127.0.0.1:${old.connection.port}/v1/input`, { method: 'POST', headers: { Authorization: `Bearer ${old.connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
    assert.equal(posted.status, 200);
    const current = old;
    const checkpoint = await current.prepareRuntimeSwitch().catch(async () => { await current.resumeRuntime(); return current.prepareRuntimeSwitch(); });
    await old.close();
    old = undefined;
    const entry = join(directory, 'entry.cjs');
    await writeFile(entry, `${fail ? "if(process.argv[5]==='candidate')throw new Error('authored startup failure');" : ''}require(${JSON.stringify(resolve('dist/server/main.cjs'))});`);
    const installed = { node: process.execPath, server: entry, desktop: resolve('release/Ada-verification/Ada.exe') };
    await state.installation(installed);
    let module = null;
    if (fail) {
      const moduleId = randomUUID(), folder = join(directory, 'runtime-releases', moduleId); await mkdir(folder, { recursive: true });
      const code = `exports.startServer=async(...args)=>{await require('node:fs/promises').writeFile(require('node:path').join(args[0],'restored-module.txt'),'previous active code');return require(${JSON.stringify(resolve('dist/server/runtime-entry.cjs'))}).startServer(...args);};`;
      await writeFile(join(folder, 'runtime-entry.cjs'), code);
      const metadata = JSON.parse(await readFile(resolve('dist/server/runtime.json'), 'utf8')) as RuntimeMetadata;
      const manifest = { version: 1, id: moduleId, proposalId: randomUUID(), evaluationId: randomUUID(), createdAt: new Date().toISOString(), sourceHash: metadata.build.sourceHash,
        metadata, ...(metadata.composition ? { composition: metadata.composition } : {}),
        files: [{ path: 'runtime-entry.cjs', hash: createHash('sha256').update(code).digest('hex'), bytes: Buffer.byteLength(code) }] };
      await writeFile(join(folder, 'release.json'), JSON.stringify(manifest));
      module = { id: moduleId, hash: createHash('sha256').update(JSON.stringify(manifest)).digest('hex') };
      await new RuntimeReleases(directory).select(module, null, checkpoint.id);
      const plugins = new PluginSelections(directory, metadata.build.sourceHash), selectedPlugins = await plugins.read();
      await plugins.rebindRelease(selectedPlugins.active.generation, { releaseDigest: module.hash, buildCompositionDigest: metadata.composition?.digest ?? null });
    }
    await state.prepare({ version: 1, checkpointId: checkpoint.id, installed, module, phase: 'prepared', ...(!fail ? { desktopPid: process.pid, managerPid: process.pid } : {}),
      request: { id, taskId: null, target: null, expected: null, mode: 'restore', reason: 'Isolated executable handoff fixture.', createdAt: new Date().toISOString() } });
    let clientReadyAt = 0, managerReadyAt = 0;
    const interfaces = fail ? Promise.resolve() : (async () => {
      const until = Date.now() + 10_000;
      while ((await state.selection())?.handoffId !== id) { assert.ok(Date.now() < until, 'Wait for this handoff selection.'); await engineDelay(25); }
      const status = { reference: null, pid: process.pid, observedAt: new Date().toISOString(), handoffId: id, nonce: randomUUID() };
      await state.write(join(state.root, 'desktop-status.json'), status); clientReadyAt = Date.now();
      await state.write(join(state.root, 'manager-status.json'), { ...status, nonce: 'invalid readiness' });
      await engineDelay(400);
      await state.write(join(state.root, 'manager-status.json'), { ...status, observedAt: new Date().toISOString(), nonce: randomUUID() }); managerReadyAt = Date.now();
    })();
    const result = await new EngineHandoffWorker(directory, 10_000).run(id);
    if (!fail) assert.ok(managerReadyAt > clientReadyAt && Date.now() >= managerReadyAt, 'Client readiness alone cannot admit an open server manager.');
    await interfaces;
    assert.equal(result.phase, fail ? 'failed' : 'committed');
    assert.equal(await coordinatorPresent(directory), true);
    ready = await state.read<EngineReady>(state.path(id, `${fail ? 'previous' : 'candidate'}-ready.json`));
    assert.ok(ready);
    const response = await fetch(`http://127.0.0.1:${ready.connection.port}/v1/health`, { headers: { Authorization: `Bearer ${ready.connection.token}` } });
    const health = await response.json() as { maintenance: boolean; instanceId: string };
    assert.equal(health.maintenance, false); assert.equal(health.instanceId, ready.connection.instanceId);
    const published = JSON.parse(await readFile(join(directory, 'connection.json'), 'utf8'));
    assert.equal(published.instanceId, ready.connection.instanceId);
    const conversation = await fetch(`http://127.0.0.1:${ready.connection.port}/v1/conversation`, { headers: { Authorization: `Bearer ${ready.connection.token}` } });
    assert.match(await conversation.text(), /Keep this owner input across engine changes/);
    assert.deepEqual(await new EngineHandoffWorker(directory, 1000).run(id), result, 'A completed handoff does not spawn another coordinator.');
    assert.equal((await state.handoffs()).length, 1);
    if (module) {
      assert.deepEqual((await new RuntimeReleases(directory).selection())!.current, module);
      assert.equal(await readFile(join(directory, 'restored-module.txt'), 'utf8'), 'previous active code');
    }
  } finally {
    await old?.close();
    if (!ready) {
      ready = await state.read<EngineReady>(state.path(id, 'previous-ready.json')) ?? await state.read<EngineReady>(state.path(id, 'candidate-ready.json'));
    }
    // This identity came only from our isolated handoff's authenticated readiness record.
    if (ready) { try { process.kill(ready.connection.pid); } catch { /* Already exited. */ } }
    for (let tries = 0; tries < 100 && await coordinatorPresent(directory); tries++) await engineDelay(50);
    assert.equal(await coordinatorPresent(directory), false);
    assert.equal(dirname(directory), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada engine handoff '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('engine publication recovers the last validated selection and handoff after unreadable records', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada engine handoff ')), state = new EngineState(directory);
  try {
    const reference = { id: randomUUID(), hash: 'c'.repeat(64) }, checkpointId = randomUUID();
    const selected = await state.select(reference, null, checkpointId);
    await writeFile(join(state.root, 'active.json'), '{interrupted');
    assert.deepEqual(await state.selection(), selected);
    const id = randomUUID(), installed = { node: process.execPath, server: resolve('dist/server/main.cjs'), desktop: resolve('release/Ada-verification/Ada.exe') };
    const prepared = await state.prepare({ version: 1, installed, checkpointId, module: null, phase: 'prepared',
      request: { id, taskId: null, target: null, expected: reference, mode: 'restore', reason: 'Publication recovery fixture.', createdAt: new Date().toISOString() } });
    const starting = await state.update(prepared, 'starting');
    await writeFile(state.path(id, 'state.json'), '{}');
    assert.deepEqual(await state.handoffs(), [starting]);
    await writeFile(`${state.path(id, 'state.json')}.recovery`, '{broken');
    await assert.rejects(state.handoffs(), /JSON/);
  } finally {
    assert.equal(dirname(directory), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada engine handoff '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('an interrupted handoff joins its healthy suspended candidate without spawning a second coordinator', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada engine handoff ')), state = new EngineState(directory), id = randomUUID(), nonce = randomUUID();
  let child: ChildProcess | undefined;
  try {
    const persistence = new Persistence(join(directory, 'ada.sqlite')); try { await persistence.ready; } finally { await persistence.close(); }
    const installed = { node: process.execPath, server: resolve('dist/server/main.cjs'), desktop: resolve('release/Ada-verification/Ada.exe') };
    const prepared = await state.prepare({ version: 1, installed, checkpointId: randomUUID(), module: null, phase: 'prepared',
      request: { id, taskId: null, target: null, expected: null, mode: 'restore', reason: 'Interrupted worker fixture.', createdAt: new Date().toISOString() } });
    await state.update(prepared, 'starting');
    child = spawn(process.execPath, [installed.server, directory, '--engine-handoff', id, 'candidate', nonce], { windowsHide: true, stdio: 'ignore' });
    const until = Date.now() + 10_000;
    while (!await state.read(state.path(id, 'candidate-ready.json'))) {
      if (Date.now() > until || child.exitCode !== null) throw new Error('Fixture candidate failed to start.');
      await engineDelay(50);
    }
    const before = await state.read<EngineReady>(state.path(id, 'candidate-ready.json'));
    const result = await new EngineHandoffWorker(directory, 5000).run(id);
    assert.equal(result.phase, 'committed');
    const after = await state.read<EngineReady>(state.path(id, 'candidate-ready.json'));
    assert.equal(after!.nonce, before!.nonce); assert.equal(after!.connection.pid, child.pid);
  } finally {
    child?.kill();
    for (let tries = 0; tries < 100 && await coordinatorPresent(directory); tries++) await engineDelay(50);
    assert.equal(await coordinatorPresent(directory), false);
    assert.equal(dirname(directory), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada engine handoff '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
