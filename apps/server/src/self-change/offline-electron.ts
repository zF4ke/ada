import { copyFile, lstat, mkdir, mkdtemp, open, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { homedir } from 'node:os';
import { WindowsProcess, processEnvironment } from '../work/process.ts';

const maximumArchiveBytes = 512 * 1024 * 1024;
async function installed(directory: string, version: string) {
  try {
    return (await readFile(join(directory, 'dist/version'), 'utf8')).trim().replace(/^v/, '') === version &&
      await readFile(join(directory, 'path.txt'), 'utf8') === 'electron.exe' && (await lstat(join(directory, 'dist/electron.exe'))).isFile();
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false; throw error; }
}
function inside(root: string, path: string) {
  const local = relative(root, path);
  if (!local || isAbsolute(local) || local.split(/[\\/]/).includes('..')) throw new Error('Unsafe offline Electron path.');
  return path;
}

/** Provision the official installer from a verified private cache before require('electron') can download. */
export async function prepareOfflineElectron(repository: string, options: { directory: string; nodeExecutable: string; processes: Pick<WindowsProcess, 'run'>;
  signal: AbortSignal; authorize(): Promise<boolean>; cacheRoot?: string }) {
  const { signal, authorize } = options;
  signal.throwIfAborted(); repository = await realpath(repository);
  const electron = inside(repository, await realpath(join(repository, 'node_modules/electron')));
  const metadata = JSON.parse(await readFile(join(electron, 'package.json'), 'utf8')) as { version?: string };
  if (typeof metadata.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(metadata.version) || process.platform !== 'win32' || process.arch !== 'x64') throw new Error('The offline build needs a pinned Windows x64 Electron package.');
  const version = metadata.version;
  if (await installed(electron, version)) return;
  const name = `electron-v${version}-win32-x64.zip`, url = `https://github.com/electron/electron/releases/download/v${version}`;
  const key = createHash('sha256').update(url).digest('hex');
  const checksums = JSON.parse(await readFile(join(electron, 'checksums.json'), 'utf8')) as Record<string, unknown>;
  const expected = checksums[name];
  if (typeof expected !== 'string' || !/^[a-f0-9]{64}$/.test(expected)) throw new Error('The installed Electron package has no pinned archive checksum.');
  const cache = options.cacheRoot ?? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'electron/Cache');
  const archive = join(cache, key, name), info = await lstat(archive).catch(error => {
    if (error.code === 'ENOENT') throw new Error(`Electron ${version} is missing from the offline cache. Prepare its exact build inputs before retrying.`); throw error;
  });
  if (!info.isFile() || info.isSymbolicLink() || info.size < 1 || info.size > maximumArchiveBytes) throw new Error('The offline Electron archive is invalid.');
  const artifacts = join(repository, 'artifacts'); await mkdir(artifacts, { recursive: true });
  inside(repository, await realpath(artifacts));
  const temporary = await mkdtemp(join(artifacts, 'offline-electron-')), privateCache = join(temporary, 'Cache');
  let released = true;
  try {
    const target = join(privateCache, key, name); await mkdir(dirname(target), { recursive: true }); await copyFile(archive, target);
    const file = await open(target, 'r'), hash = createHash('sha256'); let bytes = 0;
    try {
      for await (const chunk of file.createReadStream({ autoClose: false })) { signal.throwIfAborted(); bytes += chunk.length; if (bytes > maximumArchiveBytes) throw new Error('The offline Electron archive is too large.'); hash.update(chunk); }
    } finally { await file.close(); }
    if (bytes !== info.size || hash.digest('hex') !== expected) throw new Error('The offline Electron archive does not match its pinned checksum. No download was attempted.');
    const guard = join(temporary, 'offline.cjs');
    await writeFile(guard, `const blocked=()=>{throw new Error('Network access is disabled during offline Electron preparation.');};
globalThis.fetch=async()=>blocked();require('node:net').Socket.prototype.connect=blocked;require('node:tls').connect=blocked;require('node:dgram').createSocket=blocked;
require('node:module').syncBuiltinESMExports();`);
    signal.throwIfAborted(); if (!await authorize()) throw new Error('Stopped before preparing offline Electron.');
    const result = await options.processes.run({ attempt: randomUUID(), executable: options.nodeExecutable, arguments: ['--require', guard, join(electron, 'install.js')], cwd: repository,
      environment: { ...processEnvironment(options.directory), electron_config_cache: privateCache, ELECTRON_INSTALL_PLATFORM: 'win32', ELECTRON_INSTALL_ARCH: 'x64' } },
    AbortSignal.any([signal, AbortSignal.timeout(120_000)]), authorize);
    released = result.released;
    if (!result.released || result.outcome !== 'exited' || result.exitCode !== 0 || result.truncated) throw new Error(result.error || result.stderr.slice(-2000) || 'The official offline Electron installer did not finish.');
    if (!await installed(electron, version)) throw new Error('The official Electron installer did not produce the pinned executable.');
  } finally {
    if (released) { inside(repository, await realpath(temporary)); await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  }
}
