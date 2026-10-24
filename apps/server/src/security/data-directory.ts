import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { lstat, mkdir, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export type DataDirectoryStage = 'validating' | 'waiting' | 'checking' | 'repairing' | 'verifying' | 'complete';
export type DataDirectoryProgress = { stage: DataDirectoryStage; elapsedMs: number; totalElapsedMs?: number; stageDurationsMs?: Partial<Record<DataDirectoryStage, number>> };
// This is the existing permission-helper bound, independent of ordinary server initialization.
export const dataDirectoryPolicy = { timeoutMs: 300_000 };

/** Resolve beside the server bundle, or its sibling desktop/bootstrap bundle. */
export function dataDirectoryHelper(bundleDirectory = __dirname, resourcesDirectory = process.resourcesPath): string {
  const candidates = [join(bundleDirectory, 'AdaDataDirectory.exe'), join(bundleDirectory, '..', 'AdaDataDirectory.exe'), join(bundleDirectory, '..', 'plugin-host', 'AdaDataDirectory.exe'), join(bundleDirectory, '..', 'server', 'AdaDataDirectory.exe'),
    ...(resourcesDirectory ? [join(resourcesDirectory, 'plugin-host', 'AdaDataDirectory.exe'), join(resourcesDirectory, 'server', 'AdaDataDirectory.exe')] : [])];
  const helper = candidates.find(path => existsSync(path));
  if (!helper) throw new Error('Ada data permission helper is missing. Repair the installation.');
  return helper;
}

/** Validate the dedicated root before startup opens a window or writes diagnostics there. */
export async function validateDataDirectory(directory: string) {
  const path = resolve(directory);
  const forbidden = [dirname(path), homedir(), process.env.LOCALAPPDATA, process.env.APPDATA, process.env.SystemRoot].filter(Boolean).map(value => resolve(value!).toLowerCase());
  const homeRelative = relative(path, homedir());
  if (dirname(path) === path || forbidden.includes(path.toLowerCase()) || homeRelative && !isAbsolute(homeRelative) && homeRelative !== '..' && !homeRelative.startsWith(`..${sep}`)) throw new Error('Choose a dedicated folder for Ada data.');
  await mkdir(path, { recursive: true });
  if ((await lstat(path)).isSymbolicLink() || (await realpath(path)).toLowerCase() !== path.toLowerCase()) throw new Error('Ada data cannot use a linked directory.');
  if (process.platform !== 'win32') throw new Error('Protected Ada data requires Windows.');
  return path;
}

/** Keep Ada's data separate from permissions inherited from development tools. */
export async function protectDataDirectory(directory: string, progress?: (value: DataDirectoryProgress) => void, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const path = await validateDataDirectory(directory);
  signal?.throwIfAborted();
  await new Promise<void>((accept, reject) => {
    const started = performance.now();
    const child = spawn(dataDirectoryHelper(), [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let output = '', complete = false;
    let previous: DataDirectoryProgress | undefined;
    const durations: Partial<Record<DataDirectoryStage, number>> = {};
    let settled = false;
    const failure = () => new Error('Windows could not protect Ada data permissions.');
    const cleanup = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
    const finish = (error?: unknown) => {
      if (settled) return;
      settled = true; cleanup();
      if (error) reject(error); else accept();
    };
    // Do not terminate an ACL write mid-propagation. Fail closed and release our process handles.
    const abandon = (error: unknown) => {
      finish(error); child.stdout.destroy(); child.stdin.destroy(); child.unref();
    };
    const onAbort = () => abandon(signal?.reason ?? failure());
    const timer = setTimeout(() => abandon(failure()), dataDirectoryPolicy.timeoutMs);
    child.stdout.on('data', bytes => {
      output += bytes.toString('utf8');
      let end: number;
      while ((end = output.indexOf('\n')) >= 0) {
        const line = output.slice(0, end); output = output.slice(end + 1);
        try {
          const value = JSON.parse(line) as DataDirectoryProgress;
          if (['validating', 'waiting', 'checking', 'repairing', 'verifying', 'complete'].includes(value.stage) && Number.isSafeInteger(value.elapsedMs) && value.elapsedMs >= 0) {
            complete ||= value.stage === 'complete';
            if (previous) durations[previous.stage] = value.elapsedMs - previous.elapsedMs;
            previous = value;
            progress?.({ ...value, totalElapsedMs: Math.round(performance.now() - started), stageDurationsMs: { ...durations } });
          }
        } catch { /* Ignore malformed diagnostic output. Exit and completion still gate protection. */ }
      }
      if (output.length > 4096) abandon(failure());
    });
    child.once('error', () => finish(failure()));
    child.once('close', code => finish(signal?.aborted ? signal.reason : code === 0 && complete ? undefined : failure()));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(path));
    signal?.addEventListener('abort', onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}
