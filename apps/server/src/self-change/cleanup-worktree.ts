import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, lstat, realpath } from 'node:fs/promises';
import { delimiter, isAbsolute, relative, resolve } from 'node:path';
import { processEnvironment } from '../work/process.ts';

export type CleanupGit = (cwd: string, args: string[]) => Promise<string>;
export function cleanupGitFor(directory?: string): CleanupGit {
  return async (cwd, args) => {
    const environment = processEnvironment(directory);
    const searchPath = Object.entries(environment).find(([key]) => key.toLowerCase() === 'path')?.[1] ?? '';
    let executable: string | undefined;
    for (const entry of searchPath.split(delimiter).filter(Boolean)) {
      const candidate = resolve(entry, process.platform === 'win32' ? 'git.exe' : 'git');
      if (await access(candidate).then(() => true, () => false)) { executable = candidate; break; }
    }
    if (!executable) throw new Error('Git is unavailable for candidate cleanup.');
    return (await promisify(execFile)(executable, ['-c', 'core.longpaths=true', ...args],
      { cwd, env: environment, windowsHide: true, timeout: 30_000, maxBuffer: 4 * 1024 * 1024 })).stdout;
  };
}
export const cleanupGit = cleanupGitFor();
const cacheRoots = new Set(['node_modules', 'dist', 'release']);
const same = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

/** Git unregisters each worktree. No recursive filesystem deletion or branch deletion is used. */
export async function removeDisposableWorktree(repository: string, workspace: string, side: 'baseline' | 'candidate', baseline: string, id: string,
  git: CleanupGit, authorize: () => Promise<boolean>, remove = true, discardDraft = false): Promise<boolean> {
  const target = resolve(workspace, side), repositoryRoot = await realpath(repository);
  const within = relative(workspace, target);
  if (!within || within.startsWith('..') || isAbsolute(within)) throw new Error('Cleanup target escaped the managed workspace.');
  const stat = await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (!stat) return true;
  if (!stat.isDirectory() || stat.isSymbolicLink() || !same(await realpath(target), target)) return false;
  if (!same((await git(target, ['rev-parse', '--show-toplevel'])).trim(), target)) return false;
  const registered = (await git(repositoryRoot, ['worktree', 'list', '--porcelain', '-z'])).split('\0\0').find(record => record.split('\0').some(line => line.startsWith('worktree ') && same(line.slice(9), target)));
  if (!registered || registered.split('\0').some(line => line.startsWith('locked'))) return false;
  const branch = (await git(target, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')).trim();
  if (side === 'candidate' ? branch !== `ada/change-${id}` : (await git(target, ['rev-parse', 'HEAD'])).trim() !== baseline) return false;
  const dirty = Boolean((await git(target, ['status', '--porcelain', '--untracked-files=all'])).trim());
  if (dirty && !discardDraft) return false;
  const ignored = (await git(target, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
  if (ignored.some(path => !cacheRoots.has(path.replaceAll('\\', '/').split('/')[0]!))) return false;
  if (!await authorize()) return false;
  if (!remove) return true;
  // Stopped task drafts are disposable by owner policy. Unknown ignored files and
  // protected runtime sources remain excluded even when discarding draft changes.
  await git(repositoryRoot, ['worktree', 'remove', ...(ignored.length || dirty ? ['--force'] : []), target]);
  return true;
}
