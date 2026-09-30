import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { Persistence } from '../persistence.ts';
import { processEnvironment } from '../work/process.ts';

const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const exec = promisify(execFile);
type Owner = { version: 1; taskId: string; attemptId: string; jobId: string; pid: number };
export type ToolkitRunProbe = { released: (jobId: string) => Promise<boolean>; legacyIdle: () => Promise<boolean> };
export function toolkitRunProbe(helper = join(__dirname, 'AdaJob.exe')): ToolkitRunProbe {
  const probe = async (args: string[]) => {
    const result = await exec(helper, args, { windowsHide: true, env: processEnvironment(), timeout: 15_000, maxBuffer: 4096 });
    return JSON.parse(result.stdout) as { released?: boolean; idle?: boolean };
  };
  return { released: async id => (await probe(['--probe', id])).released === true, legacyIdle: async () => (await probe(['--idle'])).idle === true };
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code !== 'ESRCH'; } };
async function directory(path: string) {
  const stat = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; return undefined; });
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw new Error('Toolkit run storage cannot be a link or a file.');
  return Boolean(stat);
}
async function root(data: string, taskId: string) {
  if (!uuid.test(taskId)) throw new Error('Invalid toolkit task identity.');
  const resolved = await realpath(data), workspaces = join(resolved, 'workspaces'), task = join(workspaces, taskId);
  for (const path of [workspaces, task, join(task, '.toolkit-runs')]) await directory(path);
  return join(task, '.toolkit-runs');
}
async function owner(folder: string, id: string, taskId: string) {
  const path = join(folder, `${id}.json`), stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Invalid toolkit run owner file.');
  const value = JSON.parse(await readFile(path, 'utf8')) as Owner;
  if (value.version !== 1 || value.taskId !== taskId || value.jobId !== id || !uuid.test(value.attemptId) || !Number.isSafeInteger(value.pid) || value.pid < 1) throw new Error('Invalid toolkit run owner.');
  return value;
}
async function runs(data: string, taskId: string) {
  const folder = await root(data, taskId);
  if (!await directory(folder)) return [];
  const names = await readdir(folder), ids = new Set(names.map(name => name.replace(/\.json$/, '')));
  if ([...ids].some(id => !uuid.test(id)) || names.some(name => !ids.has(name) && !name.endsWith('.json'))) throw new Error('Unrecognized toolkit run files require cleanup.');
  const result = [];
  for (const id of ids) {
    await directory(join(folder, id));
    result.push(await owner(folder, id, taskId));
  }
  return result;
}
async function recoverPartialRuns(data: string, taskId: string, probe: ToolkitRunProbe) {
  const folder = await root(data, taskId);
  if (!await directory(folder)) return;
  const ids = new Set((await readdir(folder)).map(name => name.replace(/\.json$/, '')));
  if ([...ids].some(id => !uuid.test(id))) throw new Error('Unrecognized toolkit run files require cleanup.');
  for (const id of ids) {
    try { await owner(folder, id, taskId); continue; } catch { /* Receipt creation may have been interrupted. */ }
    // The folder's job identity remains known, but its owner/attempt mapping is missing.
    // Exclusive startup plus helper quiescence prevents a delayed old dispatch.
    if (await probe.released(id) && await probe.legacyIdle()) await removeToolkitRun(data, taskId, id);
  }
}
export async function createToolkitRun(data: string, taskId: string, attemptId: string) {
  if (!uuid.test(attemptId)) throw new Error('Invalid toolkit attempt identity.');
  const folder = await root(data, taskId), id = randomUUID(), path = join(folder, id);
  await mkdir(folder, { recursive: true });
  await mkdir(path);
  await writeFile(join(folder, `${id}.json`), JSON.stringify({ version: 1, taskId, attemptId, jobId: id, pid: process.pid } satisfies Owner), { flag: 'wx' });
  return { id, path };
}
export async function removeToolkitRun(data: string, taskId: string, id: string) {
  if (!uuid.test(id)) throw new Error('Invalid toolkit run identity.');
  const folder = await root(data, taskId), path = resolve(folder, id), local = relative(folder, path);
  if (!local || local.startsWith('..') || isAbsolute(local)) throw new Error('Toolkit cleanup escaped its task workspace.');
  await directory(path);
  await rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  await rm(join(folder, `${id}.json`), { force: true });
}
/** File erasure must not remove a directory still owned by an uncertain process. */
export async function assertToolkitRunsReleased(data: string, taskIds: string[], probe = toolkitRunProbe()) {
  const legacy = join(await realpath(data), 'toolkit-runs');
  if (await directory(legacy) && (await readdir(legacy)).length) throw new Error('Legacy toolkit files await safe startup cleanup.');
  for (const taskId of taskIds) for (const run of await runs(data, taskId)) {
    if (alive(run.pid) || !await probe.released(run.jobId)) throw new Error('A toolkit process still owns private run files.');
  }
}
/** Call only at process startup after acquiring Ada's exclusive coordinator lock. */
export async function recoverToolkitRuns(data: string, persistence: Persistence, probe = toolkitRunProbe()) {
  const legacy = join(await realpath(data), 'toolkit-runs');
  let legacyClean = !await directory(legacy);
  if (!legacyClean && await probe.legacyIdle().catch(() => false)) {
    try { await rm(legacy, { recursive: true, force: true }); legacyClean = true; } catch { /* Retained files keep local erasure incomplete. */ }
  }
  const workspaces = join(await realpath(data), 'workspaces'), released = new Set<string>();
  if (await directory(workspaces)) for (const taskId of await readdir(workspaces)) {
    if (!uuid.test(taskId)) continue;
    try {
      await recoverPartialRuns(data, taskId, probe);
      for (const run of await runs(data, taskId)) {
        if (alive(run.pid) || !await probe.released(run.jobId)) continue;
        await removeToolkitRun(data, taskId, run.jobId); released.add(run.attemptId);
      }
    } catch { /* Unknown ownership or blocked removal remains fenced. */ }
  }
  for (const task of (await persistence.work('snapshot')).tasks) for (const attempt of await persistence.work('attempts', task.id)) {
    if (attempt.released || !['register_toolkit', 'toolkit_action'].includes(attempt.adapter) || !['pending', 'uncertain'].includes(attempt.outcome)) continue;
    const remaining = await runs(data, task.id).catch(() => undefined);
    if (!remaining || remaining.some(run => run.attemptId === attempt.id) || !released.has(attempt.id) && !legacyClean) continue;
    // A legacy attempt has no mapping. Global helper quiescence is required too.
    if (!released.has(attempt.id) && !await probe.legacyIdle().catch(() => false)) continue;
    await persistence.work('observe', { id: randomUUID(), attemptId: attempt.id, outcome: 'uncertain', released: true,
      result: { error: 'Toolkit execution was interrupted. Its effects remain uncertain; process ownership and temporary files were released after restart.' } });
  }
  return { legacyClean, released: [...released] };
}
