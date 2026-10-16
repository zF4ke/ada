import { lstat, realpath, rm } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import type { CleanupGit } from './cleanup-worktree.ts';

/** Only ignored, untracked generated roots are disposable; source drafts remain. */
export async function pruneGeneratedCaches(workspace: string, git: CleanupGit, authorize: () => Promise<boolean>) {
  const pruned: string[] = [];
  for (const side of ['baseline', 'candidate']) {
    const root = resolve(workspace, side), rootStat = await lstat(root).catch(() => null);
    if (!rootStat?.isDirectory() || rootStat.isSymbolicLink() || resolve(await realpath(root)).toLowerCase() !== root.toLowerCase()) continue;
    if (resolve((await git(root, ['rev-parse', '--show-toplevel'])).trim()).toLowerCase() !== root.toLowerCase()) continue;
    const registration = (await git(root, ['worktree', 'list', '--porcelain', '-z'])).split('\0\0')
      .find(record => record.split('\0').some(line => line.startsWith('worktree ') && resolve(line.slice(9)).toLowerCase() === root.toLowerCase()));
    if (!registration || registration.split('\0').some(line => line.startsWith('locked'))) continue;
    for (const name of ['node_modules', 'dist', 'release', 'artifacts/development/toolchain']) {
      const target = resolve(root, name), within = relative(root, target), stat = await lstat(target).catch(() => null);
      if (!within || within.startsWith('..') || isAbsolute(within) || !stat?.isDirectory() || stat.isSymbolicLink()) continue;
      if (resolve(await realpath(target)).toLowerCase() !== target.toLowerCase()) continue;
      if ((await git(root, ['ls-files', '-z', '--', name])).trim()) continue;
      if ((await git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', name])).trim()) continue;
      if (!await git(root, ['check-ignore', '--quiet', '--', name]).then(() => true, () => false)) continue;
      if (!await authorize()) return pruned;
      // Descendant symlinks are unlinked, never traversed by native rm.
      await rm(target, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
      pruned.push(`${side}/${name}`);
    }
  }
  return pruned;
}
