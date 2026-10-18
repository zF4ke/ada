import { readFile, writeFile, rename, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { ownershipName } from './self-change/engine-handoff.ts';
import type { DataDirectoryProgress } from './security/data-directory.ts';

export type StartupPhase = 'launching' | 'protecting-data' | 'checking-home' | 'opening-storage' | 'recovering-work' | 'starting-runtime' | 'listening' | 'ready' | 'failed';
export type StartupFailure = 'launch_failed' | 'server_exited' | 'storage_failure' | 'home_unavailable' | 'startup_stalled' | 'startup_timed_out';
export type ServerStartupStatus = { version: 1; attemptId: string; launcherPid: number; serverPid?: number; phase: StartupPhase; startedAt: string; updatedAt: string; failure?: StartupFailure; exitCode?: number; protection?: DataDirectoryProgress };
const statusPath = (directory: string) => join(directory, 'server-startup.json');
const phases: StartupPhase[] = ['launching', 'protecting-data', 'checking-home', 'opening-storage', 'recovering-work', 'starting-runtime', 'listening', 'ready', 'failed'];
const failures: StartupFailure[] = ['launch_failed', 'server_exited', 'storage_failure', 'home_unavailable', 'startup_stalled', 'startup_timed_out'];
const statusWritePolicy = { timeoutMs: 3000, retryIntervalMs: 20 };

export async function readStartupStatus(directory: string): Promise<ServerStartupStatus | undefined> {
  try {
    const value = JSON.parse(await readFile(statusPath(directory), 'utf8')) as ServerStartupStatus;
    if (value.version !== 1 || !/^[a-f0-9-]{36}$/.test(value.attemptId) || !Number.isSafeInteger(value.launcherPid) || value.launcherPid < 1 ||
      !phases.includes(value.phase) || !Number.isFinite(Date.parse(value.startedAt)) || !Number.isFinite(Date.parse(value.updatedAt)) ||
      value.failure !== undefined && !failures.includes(value.failure)) return undefined;
    return value;
  } catch { return undefined; }
}

async function persist(directory: string, status: ServerStartupStatus) {
  const temporary = `${statusPath(directory)}.${randomUUID()}.tmp`;
  try { await writeFile(temporary, JSON.stringify(status)); await rename(temporary, statusPath(directory)); }
  finally { await rm(temporary, { force: true }).catch(() => undefined); }
}

async function serializedWrite(directory: string, write: () => Promise<void>) {
  await mkdir(directory, { recursive: true });
  const address = `${await ownershipName(directory, 'handoff')}-startup-status`;
  const deadline = Date.now() + statusWritePolicy.timeoutMs;
  while (Date.now() < deadline) {
    const lock = createServer(socket => socket.destroy());
    try { await new Promise<void>((resolve, reject) => { lock.once('error', reject); lock.listen(address, resolve); }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw error;
      await new Promise(resolve => setTimeout(resolve, statusWritePolicy.retryIntervalMs));
      continue;
    }
    try { await write(); return; }
    finally { await new Promise<void>(resolve => lock.close(() => resolve())); }
  }
  throw new Error('The server startup status could not be retained.');
}

export async function saveStartupStatus(directory: string, status: ServerStartupStatus) {
  await serializedWrite(directory, () => persist(directory, status));
}

export async function updateStartupStatus(directory: string, attemptId: string, update: Pick<ServerStartupStatus, 'phase'> & Partial<Pick<ServerStartupStatus, 'serverPid' | 'failure' | 'exitCode' | 'protection'>>) {
  await serializedWrite(directory, async () => {
    const current = await readStartupStatus(directory);
    if (!current || current.attemptId !== attemptId || current.phase === 'ready' || current.phase === 'failed' && update.phase !== 'ready') return;
    await persist(directory, { ...current, ...update, ...(update.phase === 'ready' ? { failure: undefined, exitCode: undefined } : {}), updatedAt: new Date().toISOString() });
  });
}

export function startupAttemptId(arguments_: string[]) {
  const index = arguments_.indexOf('--ada-startup-attempt');
  const attemptId = arguments_[index + 1];
  return index >= 0 && attemptId && /^[a-f0-9-]{36}$/.test(attemptId) ? attemptId : undefined;
}

export function startupReporter(directory: string | undefined, arguments_: string[]) {
  const attemptId = startupAttemptId(arguments_);
  let unavailable = false;
  let lastProtection: DataDirectoryProgress | undefined;
  return async (phase: StartupPhase, failure?: StartupFailure, protection?: DataDirectoryProgress) => {
    lastProtection = protection ?? lastProtection;
    const timings = protection ?? (phase === 'ready' ? lastProtection : undefined);
    if (!unavailable && directory && attemptId) {
      try { await updateStartupStatus(directory, attemptId, { phase, serverPid: process.pid, ...(failure ? { failure } : {}), ...(timings ? { protection: timings } : {}) }); }
      catch {
        unavailable = true;
        console.warn('Ada Server startup progress could not be retained. Readiness will still be verified.');
      }
    }
  };
}

export function startupFailure(error: unknown): StartupFailure {
  const message = error instanceof Error ? error.message : '';
  if (/Storage could not be opened with the required engine and schema/.test(message)) return 'storage_failure';
  if (/home was exported|home transfer|server is stopped|home migration/i.test(message)) return 'home_unavailable';
  return 'server_exited';
}
