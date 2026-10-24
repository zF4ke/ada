import { createHash, randomUUID } from 'node:crypto';
import { cp, lstat, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { RuntimeReleases } from './releases.ts';
import { EngineState } from './engine-state.ts';
import { EnginePackages } from './engine-packages.ts';
import { WindowsProcess, processEnvironment } from '../work/process.ts';
import { ChangeExecutionError } from './candidates.ts';

type Bundle = { version: 1 | 2; commit?: string; dirty?: boolean; node?: string; bytes: number; files: { path: string; bytes: number; hash: string }[];
  archives?: { path: string; target: string; bytes: number; hash: string }[] };
const pending = new Map<string, Promise<string>>();

async function verify(root: string, manifestPath: string, signal: AbortSignal): Promise<Bundle> {
  const text = await readFile(manifestPath, 'utf8');
  if (text.length > 16 * 1024 * 1024) throw new Error('Development manifest is too large.');
  const manifest = JSON.parse(text) as Bundle;
  if (![1, 2].includes(manifest.version) || !Array.isArray(manifest.files) || manifest.files.length > 50_000 ||
      new Set(manifest.files.map(file => file.path)).size !== manifest.files.length || !Number.isSafeInteger(manifest.bytes) || manifest.bytes > 1024 ** 3) throw new Error('Invalid development bundle.');
  const paths: string[] = [];
  const visit = async (folder: string) => {
    const entry = await lstat(join(root, folder)); if (entry.isSymbolicLink()) throw new Error('Development bundles cannot contain links.');
    if (entry.isDirectory()) for (const name of await readdir(join(root, folder))) await visit(join(folder, name));
    else if (entry.isFile()) paths.push(folder.replaceAll('\\', '/')); else throw new Error('Invalid development file.');
  };
  await visit('');
  if (paths.length !== manifest.files.length) throw new Error('Development bundle inventory changed.');
  let total = 0;
  for (const file of manifest.files) {
    signal.throwIfAborted();
    const path = resolve(root, file.path), local = relative(root, path);
    if (!local || local.startsWith('..') || isAbsolute(local) || !paths.includes(file.path) || !/^[a-f0-9]{64}$/.test(file.hash) || !Number.isSafeInteger(file.bytes) || file.bytes < 0) throw new Error('Invalid development file identity.');
    const handle = await open(path, 'r'), hash = createHash('sha256'); let bytes = 0;
    try { for await (const chunk of handle.createReadStream()) { signal.throwIfAborted(); bytes += chunk.length; hash.update(chunk); } }
    finally { await handle.close(); }
    if (bytes !== file.bytes || hash.digest('hex') !== file.hash) throw new Error(`Development file changed: ${file.path}`);
    total += bytes;
  }
  if (total !== manifest.bytes) throw new Error('Development bundle size changed.');
  return manifest;
}

async function present(path: string) { return lstat(path).then(() => true, () => false); }

export async function ensureDevelopmentBundle(data:string,bundle:string,processes:WindowsProcess,signal:AbortSignal,authorize:()=>Promise<boolean>){return provision(resolve(data),processes,signal,authorize,resolve(bundle));}

/** Provision source and tools outside the app. Never reset a retained checkout or candidate branch. */
export async function ensureDevelopment(data: string, processes = new WindowsProcess(), signal = new AbortController().signal, authorize: () => Promise<boolean> = async () => true) {
  const key = resolve(data);
  const active = pending.get(key); if (active) return active;
  const work = provision(key, processes, signal, authorize);
  pending.set(key, work);
  try { return await work; } finally { pending.delete(key); }
}

async function provision(data: string, processes: WindowsProcess, signal: AbortSignal, authorize: () => Promise<boolean>,bundle?:string) {
  const installed = bundle??join(data, 'app', 'resources', 'development');
  let source = join(installed, 'source'), tools = installed;
  const engine = (await new EngineState(data).selection())?.current;
  if (engine&&!bundle) {
    const selected = (await new EnginePackages(data).verify(engine, signal)).root;
    const development = join(selected, 'resources', 'development');
    if (await present(join(development, 'source/source.json'))) source = join(development, 'source');
    if (await present(join(development, 'toolchain.json'))) tools = development;
  }
  const runtime = (await new RuntimeReleases(data).selection())?.current;
  if (runtime&&!bundle) {
    const selected = (await new RuntimeReleases(data).verify(runtime, signal)).root;
    if (await present(join(selected, 'development/source/source.json'))) source = join(selected, 'development/source');
  }
  if (!await present(join(source, 'source.json'))) throw new Error('This Ada installation has no source bundle. Install the current Ada server package to enable self-change.');
  const sourceManifest = await verify(join(source, 'checkout'), join(source, 'source.json'), signal);
  if (sourceManifest.dirty) throw new Error('This source bundle was built before its candidate was committed. Stage the qualified candidate or install a committed shared release.');
  if (!sourceManifest.commit || !/^[a-f0-9]{40}$/.test(sourceManifest.commit)) throw new Error('The bundled source commit is invalid.');
  const toolsManifestPath = join(tools, 'toolchain.json'), toolsText = await readFile(toolsManifestPath, 'utf8');
  if (toolsText.length > 16 * 1024 * 1024) throw new Error('Development manifest is too large.');
  const declaredTools = JSON.parse(toolsText) as Bundle;
  const toolsManifest = declaredTools.version === 2 ? declaredTools : await verify(join(tools, 'toolchain'), toolsManifestPath, signal);
  if (toolsManifest.node !== process.version) throw new Error('The bundled build runtime does not match this Ada server. Update the server package.');
  const root = join(data, 'development'), repository = join(root, 'checkout'), toolchain = join(root, 'toolchain');
  await mkdir(root, { recursive: true });
  const saveState = (phase: string, detail?: string) => writeFile(join(root, 'bootstrap.json'), JSON.stringify({ version: 1, phase, commit: sourceManifest.commit,
    sourceBytes: sourceManifest.bytes, toolBytes: toolsManifest.bytes, updatedAt: new Date().toISOString(), ...(detail ? { detail } : {}) }));
  const temporary = join(root, `bootstrap-${randomUUID()}`);
  let released = true;
  try {
    await saveState('verifying'); signal.throwIfAborted(); if (!await authorize()) throw new Error('Stopped before preparing the build environment.');
    await mkdir(temporary);
    const stagedTools = join(temporary, 'toolchain');
    let reuseTools = false;
    if (await present(toolchain)) {
      try { await verify(toolchain, toolsManifestPath, signal); reuseTools = true; }
      catch { signal.throwIfAborted(); }
    }
    if (toolsManifest.version === 2) {
      if (!toolsManifest.archives || toolsManifest.archives.length !== 2 || toolsManifest.archives[0]?.path !== 'mingit.zip' || toolsManifest.archives[0]?.target !== 'git' || toolsManifest.archives[1]?.path !== 'npm.zip' || toolsManifest.archives[1]?.target !== '') throw new Error('Invalid compressed build tools.');
      if (!reuseTools) { await saveState('preparing build tools'); await mkdir(stagedTools); }
      for (const archive of toolsManifest.archives) {
        if (!Number.isSafeInteger(archive.bytes) || archive.bytes < 1 || archive.bytes > 256 * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(archive.hash)) throw new Error('Invalid build tool archive.');
        const path = join(tools, archive.path), handle = await open(path, 'r'), hash = createHash('sha256'); let bytes = 0;
        try { for await (const chunk of handle.createReadStream()) { signal.throwIfAborted(); bytes += chunk.length; hash.update(chunk); } } finally { await handle.close(); }
        if (bytes !== archive.bytes || hash.digest('hex') !== archive.hash) throw new Error('The compressed build tools changed.');
        if (reuseTools) continue;
        const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
        const script = `Expand-Archive -LiteralPath ${literal(path)} -DestinationPath ${literal(join(stagedTools, archive.target))}`;
        const result = await processes.run({ attempt: randomUUID(), executable: join(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe'),
          arguments: ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], cwd: temporary, environment: processEnvironment(data) }, signal, authorize);
        if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released) throw new ChangeExecutionError('Could not unpack the build tools.', result.released);
      }
      if (!reuseTools) await cp(process.execPath, join(stagedTools, 'node.exe'));
    } else if (!reuseTools) await cp(join(tools, 'toolchain'), stagedTools, { recursive: true });
    if (!reuseTools) {
      await verify(stagedTools, toolsManifestPath, signal);
      const oldTools = join(temporary, 'previous-toolchain');
      if (await present(toolchain)) await rename(toolchain, oldTools);
      try { await rename(join(temporary, 'toolchain'), toolchain); }
      catch (error) { if (await present(oldTools)) await rename(oldTools, toolchain); throw error; }
    }
    const git = async (args: string[], cwd: string) => {
      const result = await processes.run({ attempt: randomUUID(), executable: join(toolchain, 'git/cmd/git.exe'), arguments: ['-c', 'core.longpaths=true', ...args], cwd,
        environment: processEnvironment(data) }, signal, authorize);
      if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released || result.truncated) throw new ChangeExecutionError(result.stderr || 'Could not prepare the source checkout.', result.released);
      return result.stdout.trim();
    };
    await saveState('preparing source');
    if (!await present(repository)) {
      await cp(join(source, 'checkout'), join(temporary, 'checkout'), { recursive: true });
      await verify(join(temporary, 'checkout'), join(source, 'source.json'), signal);
      if (await git(['rev-parse', 'HEAD'], join(temporary, 'checkout')) !== sourceManifest.commit) throw new Error('Bundled Git history has the wrong source commit.');
      await rename(join(temporary, 'checkout'), repository);
    } else {
      await git(['fetch', '--no-tags', '--depth=1', join(source, 'checkout'), sourceManifest.commit], repository);
    }
    await git(['update-ref', `refs/ada/installed/${sourceManifest.commit}`, sourceManifest.commit], repository);
    await git(['config', 'core.longpaths', 'true'], repository);
    await saveState('ready'); return repository;
  } catch (error) {
    released = !(error instanceof ChangeExecutionError) || error.released;
    await saveState(signal.aborted ? 'stopped' : 'failed', error instanceof Error ? error.message : 'Build environment preparation failed.'); throw error;
  } finally { if (released) await rm(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
}
