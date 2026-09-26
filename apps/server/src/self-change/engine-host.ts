import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { readFile, lstat } from 'node:fs/promises';
import type { startServer } from '../http.ts';
import { EngineState, type EngineInstallation } from './engine-state.ts';
import { EnginePackages } from './engine-packages.ts';
import { RuntimeReleases, sameRelease } from './releases.ts';
import { coordinatorPresent, engineDelay } from './engine-handoff.ts';
import { processEnvironment } from '../work/process.ts';

type Server = Awaited<ReturnType<typeof startServer>>;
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
        const installed = await this.state.installation(this.installation);
        for (const path of [installed.node, installed.server, installed.desktop, join(installed.server, '..', 'engine-worker.cjs'), join(installed.server, '..', 'engine-desktop-worker.cjs')]) {
          const stat = await lstat(path);
          if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Retain a complete installed recovery package before changing engines.');
        }
        const metadata = packaged?.manifest ?? JSON.parse(await readFile(join(installed.server, '..', 'runtime.json'), 'utf8'));
        const checkpoint = await server.prepareRuntimeSwitch();
        if (metadata.schema !== checkpoint.schema) throw new Error('This engine package needs an evaluated data migration before activation.');
        if (request.taskId && await server.switchReady(request.taskId, request.id, content, 'request_engine_change') !== 'ready') throw new Error('The engine change was stopped before activation.');
        const desktop = await this.state.read<{ pid: number; observedAt: string }>(join(this.state.root, 'desktop-status.json'));
        let desktopPid = desktop && Date.now() - Date.parse(desktop.observedAt) < 10_000 && Number.isSafeInteger(desktop.pid) ? desktop.pid : undefined;
        if (desktopPid) { try { process.kill(desktopPid, 0); } catch { desktopPid = undefined; } }
        const prepared = await this.state.prepare({ version: 1, request, checkpointId: checkpoint.id, installed, ...(desktopPid ? { desktopPid } : {}),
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
        // The worker has acquired its own lock. It still must wait for coordinator ownership.
        await this.exit(server); return true;
      } catch (error) {
        server.resumeRuntime();
        await this.state.write(this.state.path(request.id, 'rejected.json'), { status: 'failed', error: error instanceof Error ? error.message : 'Engine preparation failed.', at: new Date().toISOString() });
      }
    }
    return false;
  }
}
