import { randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { WindowsProcess, processEnvironment } from '../work/process.ts';
import { ChangeExecutionError } from './candidates.ts';

/** Qualification commits the candidate after evaluation. Refresh the shipped checkout to that exact commit. */
export async function refreshSourcePackage(data: string, candidate: string, commit: string, destination: string, processes: WindowsProcess, signal: AbortSignal, authorize: () => Promise<boolean>,baselineCommit?:string) {
  if (!await stat(join(destination, 'source.json')).then(() => true, () => false)) return false;
  const result = await processes.run({ attempt: randomUUID(), executable: process.execPath,
    arguments: [join(candidate, 'scripts/bundle-source.mjs'), candidate, commit, destination], cwd: candidate,
    environment: {...processEnvironment(data),...(baselineCommit?{ADA_COMPOSITION_BASELINE:baselineCommit}:{})} }, signal, authorize);
  if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released) {
    throw new ChangeExecutionError(result.stderr || 'The evaluated source could not be packaged.', result.released);
  }
  const manifest = JSON.parse(await readFile(join(destination, 'source.json'), 'utf8')) as { commit: string };
  if (manifest.commit !== commit) throw new Error('The packaged source commit differs from the evaluated candidate.');
  return true;
}
