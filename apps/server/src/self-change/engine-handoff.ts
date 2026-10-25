import { PluginCompositionHandoff } from './plugin-handoff.ts';
import { schemaMigrationPolicy } from '../../../../packages/protocol/src/schema-migration.ts';
import { createHash, randomUUID } from 'node:crypto';
import { createConnection, createServer } from 'node:net';
import { spawn, type ChildProcess } from 'node:child_process';
import { join, dirname } from 'node:path';
import { realpath, readFile } from 'node:fs/promises';
import type { Connection } from '../../../../packages/protocol/src/index.ts';
import type { ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';
import { EngineState, type EngineHandoff, type EngineInstallation } from './engine-state.ts';
import { EnginePackages } from './engine-packages.ts';
import { RuntimeReleases, sameRelease } from './releases.ts';
import { processEnvironment, WindowsProcess } from '../work/process.ts';
import { parseSchemaMigration, schemaMigrationIdentity } from './schema-contract.ts';
import { requireStorageProtection, requireStorageProtectionFile } from '../../../../packages/security/src/capability.ts';

export const engineDelay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
export async function ownershipName(directory: string, kind: 'coordinator' | 'handoff') {
  const name = createHash('sha256').update((await realpath(directory)).toLowerCase()).digest('hex').slice(0, 24);
  return String.raw`\\.\pipe\ada-${kind === 'handoff' ? 'handoff-' : ''}${name}`;
}
export async function coordinatorPresent(directory: string, kind: 'coordinator' | 'handoff' = 'coordinator') {
  const name = await ownershipName(directory, kind);
  return new Promise<boolean>((resolve, reject) => {
    const socket = createConnection(name);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', error => { socket.destroy(); if (['ENOENT', 'ECONNREFUSED'].includes((error as NodeJS.ErrnoException).code ?? '')) resolve(false); else reject(error); });
    socket.setTimeout(1500, () => { socket.destroy(); reject(new Error('Coordinator ownership could not be determined.')); });
  });
}
export type EngineReady = { handoffId: string; side: 'candidate' | 'previous'; nonce: string; connection: Connection };
export type EngineCommand = { nonce: string; action: 'resume' | 'close' };

/** One bounded worker owns a handoff. It never runs task coordination or opens SQLite. */
export class EngineHandoffWorker {
  private readonly state: EngineState;
  private readonly packages: EnginePackages;
  private child?: ChildProcess;
  constructor(private readonly directory: string, private readonly timeout = 60_000) {
    this.state = new EngineState(directory); this.packages = new EnginePackages(directory);
  }
  private async executable(reference: ReleaseReference | null, installed: EngineInstallation) {
    if (!reference) { await requireStorageProtectionFile(this.directory, join(dirname(installed.server), 'runtime.json')); return installed; }
    const { root, manifest } = await this.packages.verify(reference);
    requireStorageProtection(this.directory, manifest);
    return { node: join(root, 'resources/server/node.exe'), server: join(root, 'resources/server/main.cjs'), desktop: join(root, 'Ada.exe') };
  }
  private async healthy(ready: EngineReady | null, id: string, side: EngineReady['side']) {
    if (!ready || ready.handoffId !== id || ready.side !== side || !/^[a-f0-9-]{36}$/.test(ready.nonce) ||
        !Number.isInteger(ready.connection?.port) || ready.connection.port < 1 || ready.connection.port > 65535 || !/^[a-f0-9]{64}$/.test(ready.connection.token)) return false;
    try {
      const response = await fetch(`http://127.0.0.1:${ready.connection.port}/v1/health`, { headers: { Authorization: `Bearer ${ready.connection.token}` }, signal: AbortSignal.timeout(1500) });
      return response.ok && (await response.json() as { instanceId: string }).instanceId === ready.connection.instanceId;
    } catch { return false; }
  }
  private async released() {
    const until = Date.now() + this.timeout;
    while (await coordinatorPresent(this.directory)) {
      if (Date.now() >= until) throw new Error('The prior coordinator has not released ownership. No replacement was started.');
      await engineDelay(100);
    }
  }
  private async start(value: EngineHandoff, side: EngineReady['side']) {
    await this.prepareDatabase(value, side);
    const reference = side === 'candidate' ? value.request.target : value.request.expected;
    const executable = await this.executable(reference, value.installed), nonce = randomUUID();
    const child = spawn(executable.node, [executable.server, this.directory, '--engine-handoff', value.request.id, side, nonce], {
      detached: true, stdio: 'ignore', windowsHide: true, env: processEnvironment(),
    });
    this.child = child;
    let error: Error | undefined; child.on('error', failure => { error = failure; }); child.unref();
    const until = Date.now() + this.timeout;
    while (Date.now() < until) {
      if (error) throw error;
      if (child.exitCode !== null) throw new Error(`The ${side} engine exited before readiness.`);
      const ready = await this.state.read<EngineReady>(this.state.path(value.request.id, `${side}-ready.json`));
      if (ready?.nonce === nonce && await this.healthy(ready, value.request.id, side)) return ready;
      await engineDelay(100);
    }
    // Only terminate a process this worker directly spawned. Never discover a PID by name.
    child.kill(); await this.released(); throw new Error(`The ${side} engine did not become ready.`);
  }
  private async closeCandidate(value: EngineHandoff) {
    const ready = await this.state.read<EngineReady>(this.state.path(value.request.id, 'candidate-ready.json'));
    if (await this.healthy(ready, value.request.id, 'candidate')) {
      await this.state.write(this.state.path(value.request.id, 'candidate-command.json'), { nonce: ready!.nonce, action: 'close' } satisfies EngineCommand);
    } else if (this.child && this.child.exitCode === null) this.child.kill();
    await this.released();
  }
  async run(id: string) {
    const lock = createServer(socket => socket.destroy()), name = await ownershipName(this.directory, 'handoff');
    await new Promise<void>((resolve, reject) => { lock.once('error', reject); lock.listen(name, resolve); });
    try {
      let value = await this.state.read<EngineHandoff>(this.state.path(id, 'state.json'));
      if (!value || value.version !== 1 || value.request.id !== id) throw new Error('Missing engine handoff.');
      if (value.phase === 'committed' || value.phase === 'failed') return value;
      await this.state.write(this.state.path(id, 'worker-ready.json'), { pid: process.pid, at: new Date().toISOString() });
      if (value.phase === 'restoring') return await this.restore(value);
      try {
        let ready = await this.state.read<EngineReady>(this.state.path(id, 'candidate-ready.json'));
        if (!await this.healthy(ready, id, 'candidate')) {
          if (value.phase !== 'prepared') throw new Error('The interrupted candidate did not retain a healthy coordinator.');
          await this.released();
          value = await this.state.update(value, 'starting');
          ready = await this.start(value, 'candidate');
        }
        const modules = new RuntimeReleases(this.directory), selected = await modules.selection();
        if (selected?.current && !value.startup) {
          if (!sameRelease(selected.current, value.module)) throw new Error('Compatible code selection changed during the engine handoff.');
          await modules.select(null, selected.current, value.checkpointId);
        }
        if(value.request.pluginComposition)await new PluginCompositionHandoff(this.directory).select(id);
        await this.state.select(value.request.target, value.request.expected, value.checkpointId, id, value.migration);
        if (value.desktopPid) await this.desktopReady(value, 'desktop');
        if (value.managerPid) await this.desktopReady(value, 'manager');
        if(value.request.pluginComposition)await new PluginCompositionHandoff(this.directory).complete(id);
        await this.state.write(this.state.path(id, 'candidate-command.json'), { nonce: ready!.nonce, action: 'resume' } satisfies EngineCommand);
        await this.waitPublished(ready!);
        return await this.state.update(value, 'committed');
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Engine handoff failed.';
        value = await this.state.update(value, 'restoring', message);
        return await this.restore(value);
      }
    } finally { await new Promise<void>(resolve => lock.close(() => resolve())); }
  }
  private async restore(value: EngineHandoff) {
    const id = value.request.id;
    let ready = await this.state.read<EngineReady>(this.state.path(id, 'previous-ready.json'));
    const previousHealthy = await this.healthy(ready, id, 'previous');
    // Stop candidate writers before checking whether old code can read their latest values.
    if (!previousHealthy) await this.closeCandidate(value);
    if(value.request.pluginComposition)await new PluginCompositionHandoff(this.directory).restore(id,value.error);
    else if(value.request.target)await new PluginCompositionHandoff(this.directory).restoreRelease(value.request.target.hash,'Selected engine failed during startup.');
    if (!previousHealthy) {
      await this.prepareDatabase(value, 'previous');
      const modules = new RuntimeReleases(this.directory), module = await modules.selection();
      if (!sameRelease(module?.current ?? null, value.module)) await modules.select(value.module, module?.current ?? null, value.checkpointId);
      const selected = await this.state.selection();
      if (!sameRelease(selected?.current ?? null, value.request.expected)) await this.state.select(value.request.expected, selected?.current ?? null, value.checkpointId, id,
        value.migration ? { ...value.migration, direction: value.migration.direction === 'forward' ? 'reverse' : 'forward' } : undefined);
      ready = await this.start(value, 'previous');
    }
    await this.state.write(this.state.path(id, 'previous-command.json'), { nonce: ready!.nonce, action: 'resume' } satisfies EngineCommand);
    await this.waitPublished(ready!);
    return await this.state.update(value, 'failed', value.error);
  }
  private async desktopReady(value: EngineHandoff, role: 'desktop' | 'manager') {
    const until = Date.now() + this.timeout;
    while (Date.now() < until) {
      const actual = await this.state.read<{ reference: ReleaseReference | null; pid: number; observedAt: string; handoffId?: string; nonce: string }>(join(this.state.root, `${role}-status.json`));
      if (actual && actual.handoffId === value.request.id && /^[a-f0-9-]{36}$/.test(actual.nonce) && Date.now() - Date.parse(actual.observedAt) < 10_000 && sameRelease(actual.reference, value.request.target)) {
        try { process.kill(actual.pid, 0); return; } catch { /* A exited desktop does not confirm readiness. */ }
      }
      const failed = await this.state.read<{ reference: ReleaseReference | null; error: string }>(join(this.state.root, `${role}-failed.json`));
      if (failed && sameRelease(failed.reference, value.request.target)) throw new Error(failed.error);
      await engineDelay(100);
    }
    throw new Error(`The open ${role === 'manager' ? 'server manager' : 'desktop'} did not confirm the selected package.`);
  }
  private async prepareDatabase(value: EngineHandoff, side: EngineReady['side']) {
    if (!value.migration) return;
    const { root } = await this.packages.verify(value.migration.package);
    await requireStorageProtectionFile(this.directory, join(root, 'resources/server/runtime.json'));
    const path = join(root, 'resources/server/schema-change.json');
    const plan = parseSchemaMigration(JSON.parse(await readFile(path, 'utf8')));
    if (schemaMigrationIdentity(plan) !== value.migration.hash) throw new Error('The evaluated schema migration changed.');
    const lower = value.migration.lower ? (await this.packages.verify(value.migration.lower)).root : dirname(value.installed.desktop);
    const direction = side === 'candidate' ? value.migration.direction : value.migration.direction === 'forward' ? 'reverse' : 'forward';
    const result = await new WindowsProcess(join(root, 'resources/server/AdaJob.exe')).run({ attempt: randomUUID(), executable: join(root, 'resources/server/node.exe'),
      arguments: [join(root, 'resources/server/schema-worker.cjs'), this.directory, path, direction, value.request.id, side === 'previous' || value.startup ? 'ensure' : 'apply',
        JSON.stringify({ lower, higher: root, fromSchema: value.migration.fromSchema, toSchema: value.migration.toSchema })], cwd: root },
    AbortSignal.timeout(schemaMigrationPolicy.workerMs), async () => true);
    if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released) throw new Error(result.stderr.trim() || 'Database migration did not complete. Current data was retained.');
    const receipt = JSON.parse(result.stdout);
    if (receipt.migration !== value.migration.hash || receipt.direction !== direction) throw new Error('The database migration receipt did not match this handoff.');
  }
  private async waitPublished(ready: EngineReady) {
    const until = Date.now() + this.timeout;
    while (Date.now() < until) {
      const connection = await this.state.read<Connection>(join(this.directory, 'connection.json'));
      if (connection?.instanceId === ready.connection.instanceId && await this.healthy(ready, ready.handoffId, ready.side)) return;
      await engineDelay(100);
    }
    throw new Error('The chosen engine did not publish its resumed connection.');
  }
}
