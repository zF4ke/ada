import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { BuildComposition, PluginInstalled, PluginRef, PluginResolution, PluginSelection } from '../../../../packages/protocol/src/plugins.ts';
import { canonical, digest, packagePath } from '../../../../packages/plugins/src/identity.ts';
import { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { atomicJson } from '../../../../packages/plugins/src/files.ts';

const execute = promisify(execFile);
export async function compositionBlob(root: string, spec: string, signal: AbortSignal): Promise<Buffer | null> {
  try { return (await execute('git', ['show', spec], { cwd: root, windowsHide: true, signal, encoding: 'buffer', maxBuffer: 32_000_000 })).stdout; }
  catch (error) { if (signal.aborted) throw error; if ((error as { code?: unknown }).code === 128) return null; throw error; }
}
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
export const compositionSealPath = 'resources/plugin-composition.json';
export const compositionInputsPath = 'resources/plugin-inputs.json';
export type PatchResult = { package: PluginRef; patchId: string; beforeTree: string; afterTree: string; paths: string[]; patchHash: string };
export type CompositionAssembly = { composition: BuildComposition; candidate: string; baselineCommit: string; patches: PatchResult[]; sourceCommit: string; repairDirectory?: string };
export type CompositionRepair = { format: 1; package: PluginRef; patchId: string; reason: string; upstreamCommit: string; baselineCommit: string; candidate: string; paths: { path: string; base: string | null; current: string | null; proposed: string | null }[] };

export async function compositionGit(root: string, args: string[], signal: AbortSignal, input?: Buffer): Promise<string> {
  signal.throwIfAborted();
  if (input) {
    // execFile has no stdin option; a temporary patch file keeps argument parsing exact.
    const path = join(root, '.git-ada-' + randomUUID()); await writeFile(path, input, { flag: 'wx' });
    try { return (await execute('git', ['-c','core.autocrlf=false','-c','core.eol=lf', '-c', 'core.hooksPath=' + join(root, '.ada-no-hooks'), '-c', 'core.longpaths=true', ...args, path], { cwd: root, windowsHide: true, signal, maxBuffer: 32_000_000 })).stdout; }
    finally { const { unlink } = await import('node:fs/promises'); await unlink(path); }
  }
  return (await execute('git', ['-c','core.autocrlf=false','-c','core.eol=lf', '-c', 'core.hooksPath=' + join(root, '.ada-no-hooks'), '-c', 'core.longpaths=true', ...args], { cwd: root, windowsHide: true, signal, maxBuffer: 32_000_000 })).stdout;
}
async function safeFile(root: string, path: string) {
  packagePath(path); if (path.split('/')[0]!.toLowerCase() === '.git') throw new Error('Patches cannot change Git administration files.');
  const absolute = resolve(root, path), local = relative(root, absolute);
  if (!local || isAbsolute(local) || local.split(/[\\/]/).includes('..')) throw new Error('Patch path escapes the candidate.');
  let current = root;
  for (const part of path.split('/')) {
    current = join(current, part);
    const info = await lstat(current).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!info) break;
    if (info.isSymbolicLink()) throw new Error('Patches cannot follow links or reparse points.');
    const actual = await realpath(current), inside = relative(root, actual);
    if (isAbsolute(inside) || inside.split(/[\\/]/).includes('..')) throw new Error('Patch path resolves outside the candidate.');
  }
  return absolute;
}
async function fileHash(root: string, path: string) {
  const target = await safeFile(root, path);
  return readFile(target).then(sha, error => { if (error.code === 'ENOENT') return null; throw error; });
}
export async function compositionSourceHash(root: string, signal: AbortSignal, excludeSeal = false) {
  const names = (await compositionGit(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], signal)).split('\0').filter(Boolean)
    .filter(path => /^(apps\/|packages\/|resources\/|scripts\/|package(?:-lock)?\.json$|tsconfig\.json$)/.test(path) && (!excludeSeal || path !== compositionSealPath));
  const hash = createHash('sha256');
  for (const path of [...new Set(names)].sort()) {
    hash.update(path).update('\0'); const actual = await fileHash(root, path);
    hash.update(actual ? Buffer.from(actual, 'hex') : 'deleted');
  }
  return hash.digest('hex');
}
export function verifyComposition(composition: BuildComposition) {
  const { digest: seal, ...body } = composition;
  if (composition.format !== 1 || composition.pluginApi !== 1 || digest(canonical(body)) !== seal || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(composition.upstream.commit) ||
    [composition.upstream.sourceHash, composition.generatedSourceDigest, composition.dependencyLockDigest].some(value => !/^[a-f0-9]{64}$/.test(value)) || new Set(composition.order).size !== composition.order.length ||
    composition.order.length!==composition.packages.length||new Set(composition.packages.map(item=>item.id)).size!==composition.packages.length||
    composition.packages.some(item => !composition.order.includes(item.id))||new Set((composition.compiledInputs??[]).map(item=>item.id)).size!==(composition.compiledInputs??[]).length||
    (composition.compiledInputs??[]).some(ref=>!composition.packages.some(item=>canonical(item)===canonical(ref)))||composition.patches.some(item=>(composition.compiledInputs??[]).some(ref=>ref.id===item.package.id)||!composition.packages.some(ref=>canonical(ref)===canonical(item.package)))) throw new Error('The plugin build composition seal is invalid.');
  return composition;
}

/** Every rebuild starts at upstream, so disabling a patch never depends on reversing an edited tree. */
export class PluginCompositionAssembler {
  constructor(private readonly data: string, private readonly packages:Pick<PluginPackages,'inspect'> = new PluginPackages(data)) {}
  async assemble(input: { repository: string; candidate: string; upstreamCommit: string; baselineCommit: string; plan: PluginResolution; compiledInputs?:PluginInstalled[]; clientContract: string; serverContract: string; selection?:{pendingId:string;expectedGeneration:number;desired:PluginSelection[];namespace:'plugins'|'desktop-plugins'} }, signal: AbortSignal): Promise<CompositionAssembly> {
    if (!/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(input.upstreamCommit) || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(input.baselineCommit)) throw new Error('Exact upstream and running-baseline commits are required.');
    const candidate = resolve(input.candidate), repository = await realpath(input.repository);
    const owned = relative(resolve(this.data), candidate);
    if (!owned || isAbsolute(owned) || owned.split(/[\\/]/).includes('..')) throw new Error('Composition candidates must be inside the Ada data directory.');
    const current = await lstat(candidate).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!current) { await mkdir(dirname(candidate), { recursive: true }); await compositionGit(repository, ['worktree', 'add', '--detach', candidate, input.upstreamCommit], signal); }
    else if(!current.isDirectory()||current.isSymbolicLink())throw new Error('Composition workspaces cannot be links.');
    else if ((await compositionGit(candidate, ['rev-parse', 'HEAD'], signal)).trim() !== input.upstreamCommit || (await compositionGit(candidate, ['status', '--porcelain'], signal)).trim()) throw new Error('The assembly candidate must be the clean exact upstream base, never an already patched release.');
    if ((await compositionGit(candidate, ['ls-files', '--stage'], signal)).split('\n').some(line => /^120000|^160000/.test(line))) throw new Error('Composition bases cannot contain links or submodules.');
    const upstreamHash = await compositionSourceHash(candidate, signal), results: PatchResult[] = [], overlays = new Map<string, string>();
    const locked: PluginInstalled[] = [];
    for (const id of input.plan.order) {
      const selected = input.plan.packages.find(item => item.reference.id === id); if (!selected) throw new Error('Resolved package order is incomplete.');
      const installed = await this.packages.inspect(selected.reference); locked.push(installed);
      if (canonical(installed.manifest) !== canonical(selected.manifest)) throw new Error('A locked package changed after resolution.');
      for (const patch of installed.manifest.contributes.patches ?? []) {
        const patchKey = `${id}:${patch.id}`, bytes = await readFile(join(installed.path, patch.path));
        const recorded = installed.manifest.files.find(item => item.path === patch.path);
        if (!recorded || recorded.sha256 !== sha(bytes) || recorded.bytes !== bytes.length) throw new Error('Patch input bytes changed.');
        try {
          const keys = new Set(patch.inputs.map(item => item.path.toLowerCase()));
          if (keys.size !== patch.inputs.length) throw new Error('Case-colliding patch inputs.');
          for (const expected of patch.inputs) if (await fileHash(candidate, expected.path) !== expected.sha256) throw new Error(`Input identity differs: ${expected.path}`);
          for (const required of patch.after ?? []) if (!results.some(result => `${result.package.id}:${result.patchId}` === required || result.package.id === id && result.patchId === required)) throw new Error(`Required preceding patch is absent: ${required}`);
          const beforeTree = (await compositionGit(candidate, ['write-tree'], signal)).trim();
          if (patch.kind === 'overlay') {
            const target = patch.inputs[0]!.path, prior = overlays.get(target.toLowerCase());
            if (prior && !patch.integrates?.includes(prior)) throw new Error(`Competing overlay ${prior} needs an explicit integration revision.`);
            if (patch.outputs?.[0]?.sha256 !== sha(bytes)) throw new Error('Overlay output digest differs from its inventoried bytes.');
            const path = await safeFile(candidate, target); await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes);
            await compositionGit(candidate, ['add', '--', target], signal); overlays.set(target.toLowerCase(), patchKey);
          } else {
            const text = bytes.toString('utf8');
            if (!text.startsWith('diff --git ') || text.split(/^diff --git /m).slice(1).some(block => !/^index [a-f0-9]{40}(?:[a-f0-9]{24})?\.\.[a-f0-9]{40}(?:[a-f0-9]{24})?(?: |$)/m.test(block) && !/^old mode \d+\r?\nnew mode \d+/m.test(block) && !/^similarity index 100%\r?\nrename from .+\r?\nrename to .+/m.test(block))) throw new Error('Use ordinary full-index Git diffs with exact blob identities.');
            const stat = await compositionGit(candidate, ['apply', '--numstat', '-z'], signal, bytes), touched: string[] = [];
            const fields = stat.split('\0');
            for (let n = 0; n < fields.length; n++) {
              const value = fields[n]; if (!value) continue; const path = value.split('\t').slice(2).join('\t');
              if (path) touched.push(path); else { touched.push(fields[++n]!, fields[++n]!); }
            }
            for (const path of touched) { await safeFile(candidate, path); if (!keys.has(path.toLowerCase())) throw new Error(`Patch changes an undeclared input: ${path}`); }
            await compositionGit(candidate, ['apply', '--check', '--index', '--binary', '--whitespace=nowarn'], signal, bytes);
            await compositionGit(candidate, ['apply', '--index', '--binary', '--whitespace=nowarn'], signal, bytes);
          }
          for (const output of patch.outputs ?? []) if (await fileHash(candidate, output.path) !== output.sha256) throw new Error(`Patch output identity differs: ${output.path}`);
          const afterTree = (await compositionGit(candidate, ['write-tree'], signal)).trim(), paths = (await compositionGit(candidate, ['diff-tree', '--no-commit-id', '--name-only', '-r', '-z', beforeTree, afterTree], signal)).split('\0').filter(Boolean);
          for (const path of paths) if (!keys.has(path.toLowerCase())) throw new Error('The patch changed an undeclared path.');
          if((await compositionGit(candidate,['ls-files','--stage'],signal)).split('\n').some(line=>/^120000|^160000/.test(line)))throw new Error('Source patches cannot introduce links or submodules.');
          results.push({ package: installed.reference, patchId: patch.id, beforeTree, afterTree, paths, patchHash: sha(bytes) });
        } catch (error) {
          const repairDirectory = join(this.data, 'plugin-compositions', 'repairs', randomUUID()); await mkdir(repairDirectory, { recursive: true });
          const paths: CompositionRepair['paths'] = [];
          for (const [index, path] of patch.inputs.entries()) {
            await safeFile(candidate, path.path); const prefix = `${index}-${path.path.replaceAll('/', '_')}`;
            const base = await compositionBlob(repository, `${input.upstreamCommit}:${path.path}`, signal);
            const current = await readFile(join(candidate, path.path)).catch(() => null);
            if (base !== null) await writeFile(join(repairDirectory, prefix + '.base'), base);
            if (current) await writeFile(join(repairDirectory, prefix + '.current'), current);
            await copyFile(join(installed.path, patch.path), join(repairDirectory, prefix + '.proposed'));
            paths.push({ path: path.path, base: base === null ? null : prefix + '.base', current: current ? prefix + '.current' : null, proposed: prefix + '.proposed' });
          }
          await atomicJson(join(repairDirectory, 'repair.json'), { format: 1, package: installed.reference, patchId: patch.id, reason: error instanceof Error ? error.message : 'Patch failed.', upstreamCommit: input.upstreamCommit, baselineCommit: input.baselineCommit, candidate, paths } satisfies CompositionRepair);
          throw new Error(`Plugin ${id} patch ${patch.id} is incompatible. The current release remains selected. Base/current/proposed evidence: ${repairDirectory}. ${error instanceof Error ? error.message : ''}`);
        }
      }
    }
    const compiledInputs:PluginRef[]=[];
    for(const item of input.compiledInputs??[]){
      const prior=locked.find(value=>value.reference.id===item.reference.id);
      if(prior){if(canonical(prior.reference)!==canonical(item.reference))throw new Error('Selected source and retained compiled inputs require conflicting immutable package versions.');continue;}
      const verified=await this.packages.inspect(item.reference);
      if(!verified.manifest.entries?.desktop||canonical(verified.manifest)!==canonical(item.manifest))throw new Error('Retained compiled input bytes changed.');
      locked.push(verified);compiledInputs.push(verified.reference);
    }
    // Locked packages become ordinary hashed source inputs, including their source/UI bytes.
    const packageInputs = [];
    for (const item of locked) {
      const root = `resources/plugin-inputs/${item.reference.digest}`;
      await mkdir(join(candidate, root), { recursive: true });
      for (const file of item.manifest.files) { const target = join(candidate, root, file.path); await mkdir(dirname(target), { recursive: true }); await copyFile(join(item.path, file.path), target); }
      await writeFile(join(candidate, root, 'ada-plugin.json'), canonical(item.manifest));
      packageInputs.push({ reference: item.reference, path: root,role:compiledInputs.some(ref=>ref.id===item.reference.id)?'compiled-only':'selected' });
    }
    if(input.selection)await atomicJson(join(candidate,'resources/plugin-selection.json'),{format:1,...input.selection});
    await atomicJson(join(candidate, compositionInputsPath), { format: 1, packages: packageInputs });
    await compositionGit(candidate, ['add', '--all'], signal);
    const body = { format: 1 as const, upstream: { commit: input.upstreamCommit, sourceHash: upstreamHash }, packages: locked.map(item => item.reference), order: [...input.plan.order,...compiledInputs.map(item=>item.id)],compiledInputs,
      patches: locked.filter(item=>!compiledInputs.some(ref=>ref.id===item.reference.id)).flatMap(item => (item.manifest.contributes.patches ?? []).map(patch => ({ package: item.reference, patch }))),
      dependencyLockDigest: sha(await readFile(join(candidate, 'package-lock.json'))), generatedSourceDigest: await compositionSourceHash(candidate, signal, true), pluginApi: 1 as const,
      clientContract: input.clientContract, serverContract: input.serverContract };
    const composition = { ...body, digest: digest(canonical(body)) }; await atomicJson(join(candidate, compositionSealPath), composition);
    await compositionGit(candidate, ['add', '--all'], signal);
    return { composition, candidate, sourceCommit: input.upstreamCommit, baselineCommit: input.baselineCommit, patches: results };
  }
}
