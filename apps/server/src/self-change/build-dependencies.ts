import { cp, lstat, mkdir, readFile, realpath, stat, symlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, matchesGlob, relative, resolve } from 'node:path';

function localPath(path: string) {
  if (!path || isAbsolute(path) || /[\\:\0]/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Unsafe dependency cache path.');
  return path;
}
function contained(root: string, path: string) {
  const local = relative(root, path);
  if (isAbsolute(local) || local.split(/[\\/]/).includes('..')) throw new Error('Dependency cache path escapes its source or candidate tree.');
  return local;
}
async function destination(root: string, local: string) {
  const path = resolve(root, localPath(local));
  for (let parent = path; ; parent = dirname(parent)) {
    try { contained(root, await realpath(parent)); break; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  }
  return path;
}
async function manifest(root: string, path: string) {
  const file = resolve(root, localPath(path)); contained(root, await realpath(file));
  return readFile(file);
}
// Git creates LF candidate worktrees even when the installed source bundle uses CRLF.
const sameInput = (left: Buffer, right: Buffer) => left.toString('utf8').replaceAll('\r\n', '\n') === right.toString('utf8').replaceAll('\r\n', '\n');

/** Reuse exact installed inputs without copying cached workspace source over the candidate. */
export async function reuseBuildDependencies(repository: string, candidate: string, signal: AbortSignal): Promise<boolean> {
  signal.throwIfAborted();
  repository = await realpath(repository); candidate = await realpath(candidate);
  if (repository === candidate) throw new Error('Dependency reuse needs a separate candidate tree.');
  const modules = await lstat(join(repository, 'node_modules')).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
  if (!modules?.isDirectory()) return false;
  if (modules.isSymbolicLink()) throw new Error('Unsafe dependency cache root.');
  const lockBytes = await manifest(repository, 'package-lock.json');
  if (!sameInput(lockBytes, await manifest(candidate, 'package-lock.json'))) return false;
  const rootManifest = await manifest(repository, 'package.json');
  if (!sameInput(rootManifest, await manifest(candidate, 'package.json'))) return false;
  const lock = JSON.parse(lockBytes.toString()) as { packages: Record<string, { link?: boolean; resolved?: string }> };
  const patterns = (JSON.parse(rootManifest.toString()) as { workspaces?: unknown }).workspaces ?? [];
  if (!Array.isArray(patterns) || patterns.some(pattern => typeof pattern !== 'string')) return false;
  const workspaces = Object.keys(lock.packages).filter(path => path && !path.split('/').includes('node_modules') && patterns.some(pattern => matchesGlob(path, pattern)));
  const aliases = new Map<string, string>();
  for (const [path, entry] of Object.entries(lock.packages)) if (entry.link) {
    localPath(path);
    if (!path.split('/').includes('node_modules') || typeof entry.resolved !== 'string') throw new Error('Unsafe dependency cache link.');
    const workspace = localPath(entry.resolved);
    if (!workspaces.includes(workspace)) return false;
    aliases.set(path, workspace);
  }
  for (const path of workspaces) {
    localPath(path);
    if (!sameInput(await manifest(repository, path + '/package.json'), await manifest(candidate, path + '/package.json'))) return false;
  }
  const roots = ['node_modules'];
  for (const workspace of workspaces) {
    const path = workspace + '/node_modules', info = await lstat(join(repository, path)).catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (!info) continue;
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('Unsafe workspace dependency cache.');
    contained(repository, await realpath(join(repository, path))); roots.push(path);
  }
  for (const path of roots) {
    const target = await destination(candidate, path);
    if (await lstat(target).then(() => true, error => { if (error.code !== 'ENOENT') throw error; return false; })) throw new Error('The candidate dependency destination is not empty.');
  }
  const links = new Map<string, { target: string; directory: boolean }>();
  for (const path of roots) {
    signal.throwIfAborted();
    await cp(join(repository, path), join(candidate, path), { recursive: true, dereference: false, verbatimSymlinks: true, filter: async source => {
      signal.throwIfAborted();
      const local = relative(repository, source).replaceAll('\\', '/');
      if (aliases.has(local)) return false;
      const info = await lstat(source);
      if (!info.isSymbolicLink()) return true;
      const target = await realpath(source), targetLocal = contained(repository, target);
      links.set(local, { target: await destination(candidate, targetLocal.replaceAll('\\', '/')), directory: (await stat(target)).isDirectory() });
      return false;
    } });
  }
  for (const [path, workspace] of aliases) links.set(path, { target: await destination(candidate, workspace), directory: true });
  for (const [path, link] of links) {
    signal.throwIfAborted(); const target = await destination(candidate, path);
    await mkdir(dirname(target), { recursive: true });
    await symlink(link.target, target, link.directory ? process.platform === 'win32' ? 'junction' : 'dir' : 'file');
  }
  return true;
}
