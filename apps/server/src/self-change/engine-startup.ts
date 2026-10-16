import { createServer } from 'node:net';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { EngineState } from './engine-state.ts';
import { RuntimeReleases } from './releases.ts';
import { coordinatorPresent, ownershipName } from './engine-handoff.ts';
import { processEnvironment } from '../work/process.ts';
import { requireStorageProtectionFile } from '../../../../packages/security/src/capability.ts';

/** An old shortcut can recover an interrupted handoff without opening the database itself. */
export async function routeEngineStartup(directory: string, currentEntry: string) {
  const lock = createServer(socket => socket.destroy());
  const name = `${await ownershipName(directory, 'handoff')}-launcher`;
  try { await new Promise<void>((resolve, reject) => { lock.once('error', reject); lock.listen(name, resolve); }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') return true; throw error; }
  try {
    const state = new EngineState(directory), pending = (await state.handoffs()).find(value => !['committed', 'failed'].includes(value.phase));
    if (!pending && await coordinatorPresent(directory)) return true;
    const selected = await state.selection();
    if (!pending && !selected?.current) {
      if (selected) {
        const installed = await state.installation();
        await requireStorageProtectionFile(directory, join(installed.server, '..', 'runtime.json'));
        if (resolve(currentEntry).toLowerCase() !== resolve(installed.server).toLowerCase()) {
          await new Promise<void>(resolve => lock.close(() => resolve()));
          const child = spawn(installed.node, [installed.server, directory], { detached: true, stdio: 'ignore', windowsHide: true, env: processEnvironment() });
          await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); }); child.unref();
          return true;
        }
      }
      return false;
    }
    const installed = await state.installation();
    await requireStorageProtectionFile(directory, join(installed.server, '..', 'runtime.json'));
    const handoff = pending ?? await state.prepare({ version: 1, installed, checkpointId: selected!.checkpointId, startup: true,
      module: (await new RuntimeReleases(directory).selection())?.current ?? null, phase: 'prepared', ...(selected?.migration ? { migration: selected.migration } : {}),
      request: { id: randomUUID(), taskId: null, target: selected!.current, expected: selected!.previous, mode: 'adopt', reason: 'Resume the selected executable package.', createdAt: new Date().toISOString() } });
    const child = spawn(installed.node, [join(installed.server, '..', 'engine-worker.cjs'), directory, handoff.request.id], {
      detached: true, stdio: 'ignore', windowsHide: true, env: processEnvironment(),
    });
    await new Promise<void>((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); }); child.unref();
    return true;
  } finally { if (lock.listening) await new Promise<void>(resolve => lock.close(() => resolve())); }
}
