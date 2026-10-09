import { lstat, readFile, realpath, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';

/** Discard only stopped managed snapshots whose original Git registration no longer exists. */
export async function removeOrphanedWorktree(workspace: string, side: 'baseline' | 'candidate', authorize: () => Promise<boolean>, remove: boolean): Promise<boolean> {
  const target = resolve(workspace, side), within = relative(workspace, target);
  if (!within || within.startsWith('..') || isAbsolute(within)) return false;
  const stat = await lstat(target).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (!stat) return true;
  if (!stat.isDirectory() || stat.isSymbolicLink() || resolve(await realpath(target)).toLowerCase() !== target.toLowerCase()) return false;
  const marker = join(target, '.git'), markerStat = await lstat(marker);
  if (!markerStat.isFile() || markerStat.isSymbolicLink()) return false;
  const text = await readFile(marker, 'utf8');
  const match = /^gitdir: ([^\r\n]+)\r?\n?$/.exec(text);
  if (!match || !isAbsolute(match[1]!)) return false;
  const gitdir = resolve(match[1]!);
  if (!/[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/.test(gitdir)) return false;
  const missing = await lstat(gitdir).then(() => false, error => { if (error.code === 'ENOENT') return true; throw error; });
  if (!missing) return false;
  if (await readFile(marker, 'utf8') !== text || !await lstat(gitdir).then(() => false, error => { if (error.code === 'ENOENT') return true; throw error; }) || !await authorize()) return false;
  // Native rm unlinks descendant symlinks and junctions without traversing their targets.
  if (remove) await rm(target, { recursive: true });
  return true;
}
