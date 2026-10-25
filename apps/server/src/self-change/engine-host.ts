import { PluginCompositionHandoff } from './plugin-handoff.ts';
import { schemaMigrationPolicy } from '../../../../packages/protocol/src/schema-migration.ts';
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { readFile, lstat } from 'node:fs/promises';
import type { RuntimeServer } from './host.ts';
import { EngineState, type EngineInstallation } from './engine-state.ts';
import { EnginePackages } from './engine-packages.ts';
import { requireStorageProtection } from '../../../../packages/security/src/capability.ts';
import { RuntimeReleases, sameRelease } from './releases.ts';
import { coordinatorPresent, engineDelay } from './engine-handoff.ts';
import { processEnvironment, WindowsProcess } from '../work/process.ts';
import { randomUUID } from 'node:crypto';
import { parseSchemaMigration, schemaMigrationIdentity } from './schema-contract.ts';
import type { EngineMigration } from './engine-state.ts';
import { requireCurrentBase } from './base.ts';

type Server = RuntimeServer;
/** Safe-point preparation belongs to the current server, before the external worker takes over. */
export class EngineHost {
  readonly state: EngineState;
  constructor(private readonly directory: string, private readonly installation: EngineInstallation, private readonly exit: (server: Server) => Promise<void>) {
    this.state = new EngineState(directory);
  }
  async poll(server: Server) {
    const handoffs = await this.state.handoffs();
    const unfinished = handoffs.find(value => !['committed', 'failed'].includes(value.phase));
    if (unfinished && !await coordinatorPresent(this.directory, 'handoff')) {
      if (await this.state.read(this.state.path(unfinished.request.id, 'recovery-required.json'))) return true;
      const installed = await this.state.installation();
      const child = spawn(installed.node, [join(installed.server, '..', 'engine-worker.cjs'), this.directory, unfinished.request.id], { detached: true, stdio: 'ignore', windowsHide: true, env: processEnvironment() });
      await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); }); child.unref();
      return true;
    }
    for (const request of await this.state.requests()) {
      if (handoffs.some(value => value.request.id === request.id) || await this.state.read(this.state.path(request.id, 'rejected.json'))) continue;
      const { target, expected, mode, reason } = request, content = { target, expected, mode, reason };
      const ready = request.taskId ? await server.switchReady(request.taskId, request.id, content, 'request_engine_change') : 'ready';
      if (ready === 'waiting') continue;
      try {
        if (ready === 'rejected') throw new Error('The task no longer authorizes this engine change.');
        if (!sameRelease((await this.state.selection())?.current ?? null, expected)) throw new Error('The selected engine changed before its safe point.');
        const packaged = target ? await new EnginePackages(this.directory).verify(target) : null;
        if (mode === 'adopt') await requireCurrentBase(this.directory, packaged?.manifest.base);
        const installed = await this.state.installation(this.installation);
        for (const path of [installed.node, installed.server, installed.desktop, join(installed.server, '..', 'engine-worker.cjs'), join(installed.server, '..', 'engine-desktop-worker.cjs')]) {
          const stat = await lstat(path);
          if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Retain a complete installed recovery package before changing engines.');
        }
        const metadata = packaged?.manifest ?? JSON.parse(await readFile(join(installed.server, '..', 'runtime.json'), 'utf8'));
        requireStorageProtection(this.directory, metadata);
        const checkpoint = await server.prepareRuntimeSwitch();
        if (mode === 'adopt') await requireCurrentBase(this.directory, packaged?.manifest.base);
        let migration: EngineMigration | undefined;
        if (metadata.schema !== checkpoint.schema) {
          const reference = metadata.schema > checkpoint.schema ? target : expected;
          if (!reference) throw new Error('Retain the schema migration in the newer executable package.');
          const higher = await new EnginePackages(this.directory).verify(reference);
          const plan = parseSchemaMigration(JSON.parse(await readFile(join(higher.root, 'resources/server/schema-change.json'), 'utf8')));
          if (plan.from !== Math.min(metadata.schema, checkpoint.schema) || plan.to !== Math.max(metadata.schema, checkpoint.schema) ||
              !higher.manifest.files.some(file => file.path === 'resources/server/schema-worker.cjs')) throw new Error('This package has no compatible evaluated schema migration.');
          const direction = metadata.schema > checkpoint.schema ? 'forward' : 'reverse';
          const lower = direction === 'forward' ? expected : target;
          const lowerRoot = lower ? (await new EnginePackages(this.directory).verify(lower)).root : dirname(installed.desktop);
          const qualification = await new WindowsProcess(join(higher.root, 'resources/server/AdaJob.exe')).run({ attempt: randomUUID(),
            executable: join(higher.root, 'resources/server/node.exe'), cwd: higher.root,
            arguments: [join(higher.root, 'resources/server/schema-worker.cjs'), join(this.directory, 'checkpoints', checkpoint.id, 'ada.sqlite'),
              join(higher.root, 'resources/server/schema-change.json'), direction, request.id, 'evaluate', JSON.stringify({ lower: lowerRoot, higher: higher.root })] },
          AbortSignal.timeout(schemaMigrationPolicy.workerMs), async () => true);
          if (qualification.outcome !== 'exited' || qualification.exitCode !== 0 || !qualification.released) throw new Error(qualification.stderr.trim() || 'The schema change did not pass runtime qualification.');
          const evidence = JSON.parse(qualification.stdout);
          if (evidence.migration !== schemaMigrationIdentity(plan) || evidence.direction !== direction ||
              ![evidence.fromSchema, evidence.toSchema].every(hash => typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash))) throw new Error('Invalid schema qualification evidence.');
          migration = { package: reference, direction, hash: evidence.migration, lower, fromSchema: evidence.fromSchema, toSchema: evidence.toSchema };
        }
        if (request.taskId && await server.switchReady(request.taskId, request.id, content, 'request_engine_change') !== 'ready') throw new Error('The engine change was stopped before activation.');
        const desktop = await this.state.read<{ pid: number; observedAt: string }>(join(this.state.root, 'desktop-status.json'));
        let desktopPid = desktop && Date.now() - Date.parse(desktop.observedAt) < 10_000 && Number.isSafeInteger(desktop.pid) ? desktop.pid : undefined;
        if (desktopPid) { try { process.kill(desktopPid, 0); } catch { desktopPid = undefined; } }
        const manager = await this.state.read<{ pid: number; observedAt: string }>(join(this.state.root, 'manager-status.json'));
        let managerPid = manager && Date.now() - Date.parse(manager.observedAt) < 10_000 && Number.isSafeInteger(manager.pid) ? manager.pid : undefined;
        if (managerPid) { try { process.kill(managerPid, 0); } catch { managerPid = undefined; } }
        await new PluginCompositionHandoff(this.directory).prepare(request,{...metadata,availableCompiledRefs:packaged?JSON.parse(await readFile(join(packaged.root,'resources/app/desktop.json'),'utf8')).availableCompiledRefs:[]});
        const prepared = await this.state.prepare({ version: 1, request, checkpointId: checkpoint.id, installed, ...(desktopPid ? { desktopPid } : {}), ...(managerPid ? { managerPid } : {}), ...(migration ? { migration } : {}),
          module: (await new RuntimeReleases(this.directory).selection())?.current ?? null, phase: 'prepared' });
        let childError: Error | undefined;
        const child = spawn(process.execPath, [join(__dirname, 'engine-worker.cjs'), this.directory, request.id], {
          detached: true, stdio: 'ignore', windowsHide: true, env: processEnvironment(),
        });
        child.on('error', error => { childError = error; }); child.unref();
        const until = Date.now() + 10_000;
        while (!await this.state.read(this.state.path(request.id, 'worker-ready.json'))) {
          if (childError || child.exitCode !== null || Date.now() >= until) {
            child.kill(); await this.state.update(prepared, 'failed', 'The engine handoff worker could not start.');
            throw childError ?? new Error('The engine handoff worker could not start.');
          }
          await engineDelay(50);
        }
        if (request.taskId && await server.switchReady(request.taskId, request.id, content, 'request_engine_change') !== 'ready') {
          // This server still owns the coordinator pipe, so the waiting worker cannot have started a replacement.
          child.kill(); await this.state.update(prepared, 'failed', 'The engine change was stopped before handoff.');
          throw new Error('The engine change was stopped before handoff.');
        }
        // The worker has acquired its own lock. It still must wait for coordinator ownership.
        await this.exit(server); return true;
      } catch (error) {
        if(request.pluginComposition)await new PluginCompositionHandoff(this.directory).restore(request.id,error instanceof Error?error.message:undefined);
        await server.preparePluginResume?.(); await server.resumeRuntime();
        await this.state.write(this.state.path(request.id, 'rejected.json'), { status: 'failed', error: error instanceof Error ? error.message : 'Engine preparation failed.', at: new Date().toISOString() });
      }
    }
    return false;
  }
}
