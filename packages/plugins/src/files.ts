import { mkdir, open, readFile, rename, rm, lstat, realpath, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { randomUUID } from 'node:crypto';
import { canonical, packagePath } from './identity.ts';
import { processStartIdentity } from './process-identity.ts';

export async function renameWithRetry(source: string, destination: string) {
  for (let attempt = 0; ; attempt++) {
    try { await rename(source, destination); return; }
    catch (error) {
      if (attempt >= 11 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
      await new Promise(resolve => setTimeout(resolve, Math.min(100, 5 * 2 ** attempt)));
    }
  }
}

export async function atomicJson(path: string, value: unknown) {
  await mkdir(dirname(path), { recursive: true }); const temporary = path + '.' + randomUUID() + '.next';
  try { const file = await open(temporary, 'wx', 0o600); try { await file.writeFile(canonical(value)); await file.sync(); } finally { await file.close(); } await renameWithRetry(temporary, path); }
  finally { await rm(temporary, { force: true }); }
}
export async function optionalJson<T>(path: string): Promise<T | null> {
  try { const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8_000_000) throw new Error('Invalid managed plugin state file.'); return JSON.parse(await readFile(path, 'utf8')) as T; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}
export async function withFileLock<T>(path: string, operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  await mkdir(dirname(path), { recursive: true }); const token = randomUUID(), started = Date.now();
  const identity = await processStartIdentity(process.pid);
  if (!identity) throw new Error('The process creation identity needed for a plugin state lock is unavailable.');
  for (;;) {
    signal?.throwIfAborted();
    try { const handle = await open(path, 'wx', 0o600); try { await handle.writeFile(JSON.stringify({ pid: process.pid, identity, token })); await handle.sync(); } finally { await handle.close(); } break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const prior = await optionalJson<{ pid: number; token: string; identity?: string }>(path).catch(() => null);
      if (prior && Number.isSafeInteger(prior.pid) && prior.pid > 0 && typeof prior.token === 'string') {
        let alive = true; try { process.kill(prior.pid, 0); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ESRCH') alive = false; }
        if (alive && typeof prior.identity === 'string') { const currentIdentity = await processStartIdentity(prior.pid); if (currentIdentity !== null && currentIdentity !== prior.identity) alive = false; }
        if (!alive) { const current = await optionalJson<{ token: string }>(path); if (current?.token === prior.token) await rm(path, { force: true }); continue; }
      }
      if (Date.now() - started > 5000) throw new Error('Plugin state is locked by another operation. Retry after it finishes.');
      await new Promise(resolve => setTimeout(resolve, 15));
    }
  }
  try { return await operation(); }
  finally { const current = await optionalJson<{ token: string }>(path); if (current?.token === token) await rm(path, { force: true }); }
}
export async function regularFiles(root: string, maximum: number): Promise<string[]> {
  const actualRoot = await realpath(root), paths: string[] = [], seen = new Set<string>();
  const visit = async (prefix: string) => {
    const directory = join(root, prefix), stat = await lstat(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Plugin directories cannot be links or reparse points.');
    const resolved = await realpath(directory), local = relative(actualRoot, resolved);
    if (isAbsolute(local) || local.split(/[\\/]/).includes('..')) throw new Error('Plugin directory escapes its package.');
    for (const name of (await readdir(directory)).sort()) {
      const path = prefix ? prefix + '/' + name : name; packagePath(path);
      const normalized = path.toLowerCase(); if (seen.has(normalized)) throw new Error('Case-colliding plugin paths.'); seen.add(normalized);
      const entry = await lstat(join(root, path)); if (entry.isSymbolicLink()) throw new Error('Plugin packages cannot contain links.');
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile()) { paths.push(path); if (paths.length > maximum) throw new Error('Plugin package has too many files.'); }
      else throw new Error('Plugin package contains a special file.');
    }
  };
  await visit(''); return paths;
}
export async function boundedFile(path: string, maximum: number): Promise<Buffer> {
  const stat = await lstat(path); if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum) throw new Error('Plugin file is invalid or exceeds its byte limit.');
  const handle = await open(path, 'r');
  try { const before = await handle.stat(), bytes = await handle.readFile(), after = await handle.stat(); if (bytes.length > maximum || before.size !== bytes.length || after.size !== bytes.length || before.mtimeMs !== after.mtimeMs) throw new Error('Plugin file changed during inspection.'); return bytes; }
  finally { await handle.close(); }
}
