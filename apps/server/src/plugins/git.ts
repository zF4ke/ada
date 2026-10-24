import { randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join } from 'node:path';
import type { GitRunner } from '../../../../packages/plugins/src/acquisition.ts';
import { WindowsProcess, processEnvironment } from '../work/process.ts';
import { isBase64 } from '../../../../packages/plugins/src/identity.ts';
import { currentPluginTaskProcesses } from './task-processes.ts';

export function ownedPluginGit(directory: string, executable: string, processes: WindowsProcess | undefined = undefined, workerPath = join(__dirname, 'plugin-git-worker.cjs'), nodeExecutable = process.execPath): GitRunner {
  if (!isAbsolute(executable) || !isAbsolute(nodeExecutable)) throw new Error('Configure absolute owned Git and Node executables.');
  return async (cwd, args, signal) => {
    const environment = processEnvironment(directory); environment.GIT_TERMINAL_PROMPT = '0'; environment.GIT_CONFIG_NOSYSTEM = '1'; environment.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : '/dev/null';
    const owner = processes ?? currentPluginTaskProcesses() ?? new WindowsProcess(join(dirname(workerPath), 'AdaJob.exe'));
    const result = await owner.withOutputLimit(48_000_000).run({ attempt: randomUUID(), executable: nodeExecutable, arguments: [workerPath, executable, JSON.stringify(args)], cwd, environment }, AbortSignal.any([signal, AbortSignal.timeout(120000)]), async () => !signal.aborted);
    if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released || result.truncated) throw new Error('Plugin Git acquisition failed or process cleanup is unconfirmed.');
    if (!isBase64(result.stdout)) throw new Error('Invalid plugin Git binary response.');
    return Buffer.from(result.stdout, 'base64');
  };
}
