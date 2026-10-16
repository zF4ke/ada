import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { join, isAbsolute } from 'node:path';
import { requireStorageProtectionFile } from '../../../packages/security/src/capability.ts';
import { EngineState } from './self-change/engine-state.ts';
import { ownershipName, engineDelay } from './self-change/engine-handoff.ts';
import { processEnvironment } from './work/process.ts';
import type { DesktopEngineRequest } from '../../desktop/src/engine-selection.ts';
import { roleArguments, roleStatus } from '../../desktop/src/launch-role.ts';

async function run(directory: string, id: string) {
  const state = new EngineState(directory), request = await state.read<DesktopEngineRequest>(state.path(id, 'desktop-request.json'));
  if (!request || request.version !== 1 || request.id !== id || !Number.isSafeInteger(request.previousPid) || request.previousPid < 1 ||
      !isAbsolute(request.target) || !isAbsolute(request.fallback) || request.role !== undefined && !['client', 'manager', 'server-start'].includes(request.role)) throw new Error('Invalid desktop engine request.');
  const role = request.role ?? 'client';
  const lock = createServer(socket => socket.destroy()), name = `${await ownershipName(directory, 'handoff')}-${roleStatus(role)}`;
  await new Promise<void>((resolve, reject) => { lock.once('error', reject); lock.listen(name, resolve); });
  try {
    await state.write(state.path(id, 'desktop-worker-ready.json'), { pid: process.pid, nonce: request.nonce });
    const until = Date.now() + 30_000;
    for (;;) {
      try { process.kill(request.previousPid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') break; throw error; }
      if (Date.now() > until) throw new Error('The previous desktop did not close. No replacement was started.');
      await engineDelay(100);
    }
    const start = async (fallback: boolean) => {
      await requireStorageProtectionFile(directory, join(fallback ? request.fallback : request.target, '..', 'resources', 'app', 'desktop.json'));
      const child = spawn(fallback ? request.fallback : request.target, [...roleArguments(role), '--ada-engine-desktop', id, request.nonce, ...(fallback ? ['--ada-engine-desktop-fallback'] : [])], {
        detached: true, stdio: 'ignore', windowsHide: true, env: { ...processEnvironment(), ADA_DATA_DIR: directory },
      });
      let error: Error | undefined; child.on('error', failure => { error = failure; }); child.unref();
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline) {
        if (error) throw error;
        const ready = await state.read<{ nonce: string; pid: number; role?: string }>(state.path(id, 'desktop-ready.json'));
        if (ready?.nonce === request.nonce && ready.pid === child.pid && (ready.role ?? 'client') === role) return;
        if (child.exitCode !== null) throw new Error('The desktop engine exited before the interface was ready.');
        await engineDelay(100);
      }
      // The process identity belongs to this exact launch, not an application-name lookup.
      child.kill();
      await new Promise<void>(resolve => { if (child.exitCode !== null) resolve(); else child.once('exit', () => resolve()); });
      throw new Error('The desktop engine did not finish opening.');
    };
    try { await start(false); await state.write(state.path(id, 'desktop-result.json'), { status: 'ready', at: new Date().toISOString() }); }
    catch (error) {
      const message = error instanceof Error ? error.message : 'Desktop startup failed.';
      await state.write(join(state.root, `${roleStatus(role)}-failed.json`), { reference: request.reference, error: message });
      await start(true);
      await state.write(state.path(id, 'desktop-result.json'), { status: 'restored', error: message, at: new Date().toISOString() });
    }
  } finally { await new Promise<void>(resolve => lock.close(() => resolve())); }
}
const directory = process.argv[2], id = process.argv[3];
if (!directory || !id) throw new Error('A desktop engine handoff identity is required.');
run(directory, id).catch(error => { console.error(error instanceof Error ? error.message : 'Desktop engine recovery failed.'); process.exitCode = 1; });
