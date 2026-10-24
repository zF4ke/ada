import { verifyComposition } from './plugin-composition.ts';
import type { RuntimeMetadata } from './releases.ts';
import { canonical } from '../../../../packages/plugins/src/identity.ts';
import type { BuildComposition } from '../../../../packages/protocol/src/plugins.ts';
import { createHash, randomUUID } from 'node:crypto';
import * as nodeFiles from 'node:fs/promises';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { BuildIdentity } from '../../../../packages/protocol/src/recovery.ts';
import type { ChangeBase, ChangeCommitMessage, ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';
import { requireCurrentBase } from './base.ts';
import { ChangeCandidates, ChangeExecutionError } from './candidates.ts';
import { WindowsProcess, processEnvironment } from '../work/process.ts';
import { refreshSourcePackage } from './source-package.ts';

// Electron's patched fs treats .asar files as directories. Seals always cover physical bytes.
const { copyFile, lstat, mkdir, open, readFile, readdir, realpath, rename } = process.versions.electron
  ? createRequire(__filename)('original-fs').promises as typeof nodeFiles : nodeFiles;

type FileEntry = { path: string; hash: string; bytes: number };
export type EngineManifest = { version: 1; id: string; proposalId: string; evaluationId: string; createdAt: string;
  sourceCommit?: string; sourceHash?: string; base?: ChangeBase;composition?:BuildComposition;pluginSelection?:import('../../../../packages/protocol/src/self-change.ts').CompositionSelectionSeal;
  platform: 'win32'; arch: 'x64'; protocol: 1; schema: number; storageProtection?: 1; build: BuildIdentity; electron: string; files: FileEntry[] };
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const required = ['Ada.exe', 'resources/app/main.cjs', 'resources/app/desktop-entry.cjs', 'resources/app/desktop.json',
  'resources/server/node.exe', 'resources/server/main.cjs', 'resources/server/runtime-entry.cjs', 'resources/server/runtime.json', 'resources/server/engine-probe.cjs', 'resources/server/engine-worker.cjs', 'resources/server/engine-desktop-worker.cjs'];

async function fingerprint(path: string, signal: AbortSignal) {
  const stat = await lstat(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Engine packages require regular files.');
  const file = await open(path, 'r'), digest = createHash('sha256'), buffer = Buffer.alloc(128 * 1024);
  let bytes = 0;
  try {
    const before = await file.stat();
    for (;;) {
      signal.throwIfAborted(); const part = await file.read(buffer, 0, buffer.length, bytes);
      if (!part.bytesRead) break;
      digest.update(buffer.subarray(0, part.bytesRead)); bytes += part.bytesRead;
    }
    const after = await file.stat();
    if (before.size !== bytes || after.size !== bytes || before.mtimeMs !== after.mtimeMs) throw new Error('An engine file changed while reading it.');
    return { bytes, hash: digest.digest('hex') };
  } finally { await file.close(); }
}

async function inventory(root: string, signal: AbortSignal) {
  const result: FileEntry[] = [];
  const visit = async (folder: string) => {
    signal.throwIfAborted();
    const stat = await lstat(join(root, folder));
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Engine directories cannot be links.');
    for (const name of (await readdir(join(root, folder))).sort()) {
      const path = join(folder, name), entry = await lstat(join(root, path));
      if (entry.isSymbolicLink()) throw new Error('Engine packages cannot contain links.');
      if (entry.isDirectory()) await visit(path);
      else result.push({ path: path.replaceAll('\\', '/'), ...await fingerprint(join(root, path), signal) });
    }
  };
  await visit(''); return result;
}

/** Full executable packages are separate from compatible, in-process code releases. */
export class EnginePackages {
  constructor(private readonly directory: string, private readonly processes = new WindowsProcess()) {}
  private root(id: string) {
    if (!uuid.test(id)) throw new Error('Invalid engine release identity.');
    return resolve(this.directory, 'engine-releases', id);
  }
  async stage(proposalId: string, id: string, packagePath: string, signal: AbortSignal, authorize: () => Promise<boolean>, commitMessage?: ChangeCommitMessage | null) {
    const candidates = new ChangeCandidates(this.directory, this.processes), qualified = await candidates.qualify(proposalId, signal, authorize, commitMessage);
    await requireCurrentBase(this.directory, qualified.proposal.base, qualified.proposal.id);
    const candidate = await realpath(join(qualified.proposal.workspace, 'candidate'));
    const source = await realpath(resolve(candidate, packagePath)), inside = relative(candidate, source);
    if (!inside || inside.startsWith('..') || isAbsolute(inside)) throw new Error('Choose a complete package inside the evaluated candidate.');
    const runtime = JSON.parse(await readFile(join(source, 'resources/server/runtime.json'), 'utf8'));
    const desktop = JSON.parse(await readFile(join(source, 'resources/app/desktop.json'), 'utf8'));
    if(runtime.composition)verifyComposition(runtime.composition);
    if(canonical(runtime.composition??null)!==canonical(desktop.composition??null)||canonical(runtime.availableCompiledRefs??[])!==canonical(desktop.availableCompiledRefs??[])||canonical(runtime.pluginSelection??null)!==canonical(desktop.pluginSelection??null))throw new Error('Plugin composition, generation or compiled references differ between artifacts.');
    if(runtime.composition){
      const host=JSON.parse(await readFile(join(source,'resources/plugin-host/runtime.json'),'utf8')) as RuntimeMetadata;
      if(host.build.sourceHash!==runtime.build.sourceHash||canonical(host.composition)!==canonical(runtime.composition)||canonical(host.availableCompiledRefs??[])!==canonical(runtime.availableCompiledRefs??[])||canonical(host.pluginSelection??null)!==canonical(runtime.pluginSelection??null))throw new Error('The client plugin host differs from the evaluated component composition.');
      for(const path of ['node.exe','AdaJob.exe','plugin-worker.cjs','plugin-git-worker.cjs','builtin-inventory.json'])if(!(await lstat(join(source,'resources/plugin-host',path))).isFile())throw new Error('The evaluated client plugin host is incomplete.');
    }
    if (![undefined, 1].includes(runtime.storageProtection) || ![undefined, 1].includes(desktop.storageProtection) || runtime.storageProtection !== desktop.storageProtection) throw new Error('Package server and desktop components with matching data protection support.');
    if (runtime.protocol !== 1 || desktop.protocol !== 1 || !Number.isSafeInteger(runtime.schema) || runtime.schema < 1 ||
        runtime.build?.sourceHash !== qualified.buildSourceHash || desktop.build?.sourceHash !== qualified.buildSourceHash ||
        !/^v\d+\.\d+\.\d+$/.test(runtime.build.node) || !/^\d+\.\d+\.\d+$/.test(desktop.electron)) throw new Error('Package both engines from the evaluated source.');
    if (runtime.build.commit !== qualified.sourceCommit || desktop.build.commit !== qualified.sourceCommit) {
      throw new Error(`Qualification committed the evaluated source as ${qualified.sourceCommit}, but the package was built at another commit. Run the candidate's build and package commands again, then retry stage_engine_change with this same proposal. Keep the saved evaluator and evaluations; do not change package metadata by hand.`);
    }
    await refreshSourcePackage(this.directory, candidate, qualified.sourceCommit, join(source, 'resources/development/source'), this.processes, signal, authorize,qualified.proposal.baselineCommit);
    const files = await inventory(source, signal);
    if (required.some(path => !files.some(file => file.path === path))) throw new Error('The complete engine package is missing a required entry.');
    if (!await authorize()) throw new Error('Stopped before retaining the engine package.'); signal.throwIfAborted();
    const destination = this.root(id), temporary = `${destination}.${randomUUID()}.staging`, packageRoot = join(temporary, 'package');
    await mkdir(packageRoot, { recursive: true });
    for (const file of files) {
      signal.throwIfAborted();
      const target = join(packageRoot, file.path); await mkdir(resolve(target, '..'), { recursive: true });
      await copyFile(join(source, file.path), target);
      const copied = await fingerprint(target, signal);
      if (copied.bytes !== file.bytes || copied.hash !== file.hash) throw new Error('An engine file changed during staging.');
    }
    await this.probe(packageRoot, runtime.build.node, desktop.electron, runtime.schema, signal, authorize, runtime.storageProtection === 1);
    // A probe may execute candidate code. Check all bytes again before publication.
    const after = await inventory(packageRoot, signal);
    if (JSON.stringify(files) !== JSON.stringify(after)) throw new Error('The engine package changed during its startup check.');
    const current = await candidates.qualify(proposalId, signal, authorize);
    if (current.evaluation.id !== qualified.evaluation.id) throw new Error('The evaluation changed during engine staging.');
    await requireCurrentBase(this.directory, qualified.proposal.base, qualified.proposal.id);
    const manifest: EngineManifest = { version: 1, id, proposalId, evaluationId: qualified.evaluation.id, createdAt: new Date().toISOString(),
      sourceCommit: qualified.sourceCommit, sourceHash: qualified.evaluation.sourceHash, base: qualified.proposal.base,...(runtime.composition?{composition:runtime.composition}:{}),...(runtime.pluginSelection?{pluginSelection:runtime.pluginSelection}:{}),
      platform: 'win32', arch: 'x64', protocol: 1, schema: runtime.schema, ...(runtime.storageProtection === 1 && desktop.storageProtection === 1 ? { storageProtection: 1 } : {}), build: runtime.build, electron: desktop.electron, files };
    const bytes = JSON.stringify(manifest), handle = await open(join(temporary, 'release.json'), 'wx');
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    if (!await authorize()) throw new Error('Stopped before publishing the engine package.'); signal.throwIfAborted();
    await rename(temporary, destination);
    return { id, hash: hash(bytes), node: manifest.build.node, electron: manifest.electron, schema: manifest.schema };
  }
  async verify(reference: ReleaseReference, signal = new AbortController().signal) {
    const root = this.root(reference.id), stat = await lstat(root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Engine release directories cannot be links.');
    const manifestStat = await lstat(join(root, 'release.json'));
    if (!manifestStat.isFile() || manifestStat.isSymbolicLink()) throw new Error('Invalid engine manifest file.');
    const bytes = await readFile(join(root, 'release.json'));
    if (!/^[a-f0-9]{64}$/.test(reference.hash) || hash(bytes) !== reference.hash) throw new Error('The engine manifest changed.');
    const manifest = JSON.parse(bytes.toString('utf8')) as EngineManifest;
    if (manifest.version !== 1 || manifest.id !== reference.id || manifest.platform !== process.platform || manifest.arch !== process.arch ||
        manifest.protocol !== 1 || ![undefined, 1].includes(manifest.storageProtection) || !Number.isSafeInteger(manifest.schema) || !Array.isArray(manifest.files) ||
        required.some(path => !manifest.files.some(file => file.path === path))) throw new Error('Invalid engine package manifest.');
    const packageRoot = join(root, 'package'), actual = await inventory(packageRoot, signal);
    const expected = new Map(manifest.files.map(file => [file.path, file]));
    if (actual.length !== manifest.files.length || expected.size !== manifest.files.length) {
      const names = new Set(actual.map(file => file.path));
      const extra = actual.filter(file => !expected.has(file.path)).slice(0, 3).map(file => file.path);
      const missing = manifest.files.filter(file => !names.has(file.path)).slice(0, 3).map(file => file.path);
      throw new Error(`Engine package files differ from the evaluated release. Expected ${manifest.files.length}, observed ${actual.length}. Added: ${extra.join(', ') || 'none'}. Missing: ${missing.join(', ') || 'none'}.`);
    }
    for (const file of actual) {
      const entry = expected.get(file.path);
      if (!entry || file.bytes !== entry.bytes || file.hash !== entry.hash) throw new Error(`Engine package files differ from the evaluated release: ${file.path}`);
    }
    if(manifest.composition)verifyComposition(manifest.composition);
    return { root: packageRoot, manifest };
  }
  async probe(root: string, node: string, electron: string, schema: number, signal: AbortSignal, authorize: () => Promise<boolean>, encryptedStorage = false) {
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(60_000)]);
    for (const engine of ['node', 'electron'] as const) {
      const result = await this.processes.run({ attempt: randomUUID(), executable: join(root, engine === 'node' ? 'resources/server/node.exe' : 'Ada.exe'),
        arguments: [join(root, 'resources/server/engine-probe.cjs'), engine], cwd: root,
        environment: { ...processEnvironment(), ...(engine === 'electron' ? { ELECTRON_RUN_AS_NODE: '1' } : {}) } }, timeout, authorize);
      if (result.outcome !== 'exited' || result.exitCode !== 0 || !result.released || result.truncated) throw new ChangeExecutionError(`The ${engine} package could not complete its isolated startup check. ${result.error ?? result.stderr}`, result.released);
      let observed: { node?: string; electron?: string; nativeStorage?: boolean; storageProtection?: number; protocol?: number; schema?: number };
      try { observed = JSON.parse(result.stdout); } catch { throw new Error(`Invalid ${engine} startup evidence.`); }
      if (observed.protocol !== 1 || engine === 'node' && (observed.node !== node || observed.nativeStorage !== true || observed.schema !== schema) || engine === 'electron' && observed.electron !== electron) throw new Error(`The packaged ${engine} executable does not match its build metadata.`);
      if (engine === 'node' && encryptedStorage && observed.storageProtection !== 1) throw new Error('The packaged server did not verify encrypted storage.');
    }
  }
}
