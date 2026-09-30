import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { EngineState } from '../apps/server/src/self-change/engine-state.ts';
import { EnginePackages, type EngineManifest } from '../apps/server/src/self-change/engine-packages.ts';
import { engineDelay, coordinatorPresent, type EngineReady } from '../apps/server/src/self-change/engine-handoff.ts';
import type { Connection } from '../packages/protocol/src/index.ts';
import assert from 'node:assert/strict';
import { processEnvironment } from '../apps/server/src/work/process.ts';

async function main() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada complete engine verification ')), state = new EngineState(directory);
  const installed = resolve('release/Ada-verification'), releaseId = randomUUID(), root = join(state.root, releaseId, 'package');
  let pid: number | undefined;
  const children: ChildProcess[] = [];
  const desktopEnabled = process.argv.includes('--desktop');
  const schemaChange = process.argv.includes('--schema');
  const closeDesktop = async () => {
    const desktop = await state.read<{ pid: number }>(join(state.root, 'desktop-status.json'));
    if (desktop?.pid) { try { execFileSync(join(process.env.SystemRoot ?? 'C:/Windows', 'System32/taskkill.exe'), ['/PID', String(desktop.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* Already exited. */ } }
  };
  try {
    await mkdir(root, { recursive: true }); await cp(installed, root, { recursive: true });
    if (schemaChange) {
      const metadataPath = join(root, 'resources/server/runtime.json'), metadata = JSON.parse(await readFile(metadataPath, 'utf8'));
      const fromSchema = metadata.schema as number, toSchema = fromSchema + 1;
      // Simulate a future runtime that understands this additive schema. Qualification of authored source is tested separately.
      for (const file of ['worker.cjs', 'runtime-entry.cjs', 'main.cjs']) {
        const path = join(root, 'resources/server', file), code = await readFile(path, 'utf8');
        assert.ok(code.includes(file === 'worker.cjs' ? `version > ${fromSchema}` : `schema > ${fromSchema}`));
        await writeFile(path, code.replaceAll(`version > ${fromSchema}`, `version > ${toSchema}`).replaceAll(`schema > ${fromSchema}`, `schema > ${toSchema}`));
      }
      metadata.schema = toSchema; await writeFile(metadataPath, JSON.stringify(metadata));
      await writeFile(join(root, 'resources/server/schema-change.json'), JSON.stringify({ version: 1, from: fromSchema, to: toSchema,
        forward: ['ALTER TABLE input_command ADD COLUMN migration_note TEXT'], reverse: ['ALTER TABLE input_command DROP COLUMN migration_note'] }));
    }
    const files: EngineManifest['files'] = [];
    const walk = async (folder = '') => {
      for (const entry of (await readdir(join(root, folder), { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
        const path = join(folder, entry.name);
        if (entry.isDirectory()) await walk(path);
        else { const bytes = await readFile(join(root, path)); files.push({ path: path.replaceAll('\\', '/'), bytes: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') }); }
      }
    };
    await walk();
    const runtime = JSON.parse(await readFile(join(root, 'resources/server/runtime.json'), 'utf8'));
    const desktop = JSON.parse(await readFile(join(root, 'resources/app/desktop.json'), 'utf8'));
    const manifest: EngineManifest = { version: 1, id: releaseId, proposalId: randomUUID(), evaluationId: randomUUID(), createdAt: new Date().toISOString(),
      platform: 'win32', arch: 'x64', protocol: 1, schema: runtime.schema, build: runtime.build, electron: desktop.electron, files };
    await state.write(join(state.root, releaseId, 'release.json'), manifest, true);
    const reference = { id: releaseId, hash: createHash('sha256').update(JSON.stringify(manifest)).digest('hex') };
    await new EnginePackages(directory).verify(reference);
    const initial = spawn(join(installed, 'resources/server/node.exe'), [join(installed, 'resources/server/main.cjs'), directory], { windowsHide: true, stdio: 'ignore', env: processEnvironment() }); children.push(initial);
    pid = initial.pid;
    const connection = async () => {
      const value = await state.read<Connection>(join(directory, 'connection.json'));
      if (!value) return null;
      try {
        const response = await fetch(`http://127.0.0.1:${value.port}/v1/health`, { headers: { Authorization: `Bearer ${value.token}` }, signal: AbortSignal.timeout(1000) });
        return response.ok ? value : null;
      } catch { return null; }
    };
    const wait = async <T>(read: () => Promise<T | null | false>): Promise<T> => {
      const until = Date.now() + 90_000;
      while (Date.now() < until) { const value = await read(); if (value) return value; await engineDelay(100); }
      throw new Error('The isolated engine verification timed out.');
    };
    await wait(connection);
    if (desktopEnabled) {
      const desktop = spawn(join(installed, 'Ada.exe'), [], { windowsHide: true, stdio: 'ignore', env: { ...processEnvironment(), ADA_DATA_DIR: directory } }); children.push(desktop);
      await new Promise<void>((resolve, reject) => { desktop.once('spawn', resolve); desktop.once('error', reject); });
      await wait(async () => { if (desktop.exitCode !== null) throw new Error('The initial fixture desktop exited before readiness.'); return state.read<{ pid: number }>(join(state.root, 'desktop-status.json')); });
    }
    const switchId = randomUUID();
    await state.request({ id: switchId, taskId: null, target: reference, expected: null, mode: 'adopt', reason: 'Isolated full package verification.', createdAt: new Date().toISOString() });
    const changed = await wait(async () => (await state.handoffs()).find(item => item.request.id === switchId && ['committed', 'failed'].includes(item.phase)) ?? null);
    assert.equal(changed.phase, 'committed', changed.error);
    if (schemaChange) assert.equal(changed.migration?.direction, 'forward');
    if (desktopEnabled) {
      const status = await state.status(); assert.deepEqual(status.desktop?.reference, reference);
      assert.ok(changed.desktopPid, 'An open desktop participates in the readiness gate.');
    }
    let adopted = await wait(connection); pid = adopted.pid;
    assert.notEqual(adopted.pid, initial.pid);
    const readiness = await state.read<EngineReady>(state.path(switchId, 'candidate-ready.json'));
    assert.equal(readiness!.connection.pid, adopted.pid);
    process.kill(adopted.pid);
    await wait(async () => !await coordinatorPresent(directory));
    const originalLaunch = spawn(join(installed, 'resources/server/node.exe'), [join(installed, 'resources/server/main.cjs'), directory], { windowsHide: true, stdio: 'ignore', env: processEnvironment() }); children.push(originalLaunch);
    adopted = await wait(connection); pid = adopted.pid;
    assert.notEqual(adopted.pid, originalLaunch.pid, 'The original launcher routes to the selected complete package.');
    await wait(async () => (await state.handoffs()).some(value => value.startup && value.phase === 'committed'));
    const post = await fetch(`http://127.0.0.1:${adopted.port}/v1/input`, { method: 'POST', headers: { Authorization: `Bearer ${adopted.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 1, conversationId: 'main', commandId: randomUUID(), content: 'Owner evidence recorded after full engine adoption.' }) });
    assert.equal(post.status, 200, await post.text());
    const restoreId = randomUUID();
    const restoreBody = JSON.stringify({ id: restoreId, expected: reference, scope: 'engine' });
    const restoreResponse = await fetch(`http://127.0.0.1:${adopted.port}/v1/runtime/restore`, { method: 'POST', headers: { Authorization: `Bearer ${adopted.token}`, 'Content-Type': 'application/json' }, body: restoreBody });
    assert.equal(restoreResponse.status, 200);
    const restored = await wait(async () => {
      const rejected = await state.read<{ error: string }>(state.path(restoreId, 'rejected.json')); if (rejected) throw new Error(rejected.error);
      return (await state.handoffs()).find(item => item.request.id === restoreId && ['committed', 'failed'].includes(item.phase)) ?? null;
    });
    assert.equal(restored.phase, 'committed', restored.error);
    if (schemaChange) assert.equal(restored.migration?.direction, 'reverse');
    let current = await wait(connection); pid = current.pid;
    assert.notEqual(current.pid, adopted.pid); assert.equal((await state.selection())!.current, null);
    const replay = await fetch(`http://127.0.0.1:${current.port}/v1/runtime/restore`, { method: 'POST', headers: { Authorization: `Bearer ${current.token}`, 'Content-Type': 'application/json' }, body: restoreBody });
    assert.equal(replay.status, 200, 'Lost restoration acknowledgment remains retryable after changing executables.');
    if (desktopEnabled) { assert.equal((await state.status()).desktop?.reference, null); await closeDesktop(); }
    process.kill(current.pid);
    await wait(async () => !await coordinatorPresent(directory));
    const outdatedLaunch = spawn(join(root, 'resources/server/node.exe'), [join(root, 'resources/server/main.cjs'), directory], { windowsHide: true, stdio: 'ignore', env: processEnvironment() }); children.push(outdatedLaunch);
    current = await wait(connection); pid = current.pid;
    assert.notEqual(current.pid, outdatedLaunch.pid, 'An outdated package routes back to the restored installation.');
    const messages = await fetch(`http://127.0.0.1:${current.port}/v1/conversation`, { headers: { Authorization: `Bearer ${current.token}` } });
    assert.match(await messages.text(), /Owner evidence recorded after full engine adoption/);
    console.log('PASS: complete package adoption, actual coordinator process replacement, restoration and later owner input retention.');
    if (desktopEnabled) console.log('PASS: open Electron desktop readiness gates adoption and restoration.');
    if (schemaChange) console.log('PASS: forward schema migration, selected-runtime cold start, later input and reverse migration through the actual handoff.');
    console.log('Scope: separate packaged executables with the same verified Node/Electron versions; no owner runtime or model calls.');
  } finally {
    if (desktopEnabled) await closeDesktop();
    const current = await state.read<Connection>(join(directory, 'connection.json')); pid = current?.pid ?? pid;
    if (pid) { try { process.kill(pid); } catch { /* Already exited. */ } }
    for (const child of children) child.kill();
    for (let count = 0; count < 100 && await coordinatorPresent(directory); count++) await engineDelay(50);
    assert.equal(await coordinatorPresent(directory), false);
    assert.equal(dirname(directory), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada complete engine verification '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
