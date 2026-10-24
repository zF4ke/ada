import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sourceManifest } from './base.ts';
import { EngineState } from './engine-state.ts';
import type { ReleaseReference } from '../../../../packages/protocol/src/self-change.ts';
import { PluginSelections } from '../../../../packages/plugins/src/state.ts';
import { canonical } from '../../../../packages/plugins/src/identity.ts';
import { compositionSourceHash, verifyComposition } from './plugin-composition.ts';
import type { BuildComposition } from '../../../../packages/protocol/src/plugins.ts';
import { buildIdentity } from '../build-identity.ts';
import { incomingCompiledInputs, retainedCompiledInputs } from './compiled-inputs.ts';

const run = promisify(execFile);

/** Shared installers must contain every currently adopted source commit on the build PC. */
export async function requireIntegratedSource(repository: string, data: string, git = 'git', requireClean = false) {
  if (requireClean && (await run(git, ['status', '--porcelain'], { cwd: repository, windowsHide: true })).stdout.trim()) throw new Error('Commit the validated source before building a shared installer.');
  const adopted = [];
  let composed: BuildComposition | undefined;
  if (process.env.ADA_COMPOSITION_BUILD) {
    const state = await new PluginSelections(data, buildIdentity.sourceHash,process.env.ADA_COMPOSITION_NAMESPACE==='desktop-plugins'?'desktop-plugins':'plugins').read();
    if (state.pending?.id !== process.env.ADA_COMPOSITION_BUILD || state.pending.kind !== 'build' || state.pending.status !== 'preparing') throw new Error('The source composition has no current owner-selected pending generation.');
    composed = verifyComposition(JSON.parse(await readFile(join(repository, 'resources/plugin-composition.json'), 'utf8')));
    const desired=[...state.pending.desired];
    const companionNamespace=process.env.ADA_COMPOSITION_NAMESPACE==='desktop-plugins'?'plugins':'desktop-plugins';
    for(const item of(await new PluginSelections(data,buildIdentity.sourceHash,companionNamespace).read()).active.packages.filter(item=>item.enabled)){if(!desired.some(own=>own.package.id===item.package.id))desired.push(item);}
    const namespace=process.env.ADA_COMPOSITION_NAMESPACE==='desktop-plugins'?'desktop-plugins':'plugins',signal=new AbortController().signal;
    const retained=await retainedCompiledInputs(data,namespace,desired,signal);
    const compiled=process.env.ADA_COMPOSITION_INCOMING_HOST?await incomingCompiledInputs(data,namespace,desired,retained,process.env.ADA_COMPOSITION_INCOMING_HOST,signal):retained;
    const refs=[...desired.filter(item=>item.enabled).map(item=>item.package),...compiled.map(item=>item.reference)];
    const ordered=composed.order.map(id => refs.find(item => item.id === id));
    if (ordered.some(item=>!item) || canonical(composed.packages) !== canonical(ordered) || canonical(composed.compiledInputs??[])!==canonical(compiled.map(item=>item.reference)) ||
      composed.generatedSourceDigest !== await compositionSourceHash(repository, new AbortController().signal, true)) throw new Error('The pending composition source or exact packages changed.');
  }
  for (const folder of ['runtime-releases', 'engine-releases']) {
    const selection = folder === 'engine-releases' ? await new EngineState(data).selection()
      : await readFile(join(data, folder, 'active.json'), 'utf8').then(text => JSON.parse(text) as { current: ReleaseReference | null })
        .catch((error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return null; throw error; });
    if (!selection?.current) continue;
    const manifest = await sourceManifest(data, folder, selection.current), commit = manifest.sourceCommit;
    if (!commit || !/^[a-f0-9]{40}$/.test(commit)) throw new Error(`The adopted ${folder} release has no source commit. Recover its evaluated source before building a shared installer.`);
    try { await run(git, ['merge-base', '--is-ancestor', commit, 'HEAD'], { cwd: repository, windowsHide: true }); }
    catch {
      let equivalent = false;
      try {
        await run(git, ['cat-file', '-e', `${commit}^{commit}`], { cwd: repository, windowsHide: true });
        const cherry = (await run(git, ['cherry', 'HEAD', commit], { cwd: repository, windowsHide: true })).stdout.trim();
        const merges = (await run(git, ['rev-list', '--min-parents=2', `HEAD..${commit}`], { cwd: repository, windowsHide: true })).stdout.trim();
        equivalent = !merges && (!cherry || cherry.split('\n').every(line => line.startsWith('- ')));
      } catch { /* Missing commits cannot establish integration. */ }
      // Composition ancestry is different from the retained evaluation baseline.
      // Only an exact pending selection can replace a previously sealed composition.
      if (!equivalent && composed && manifest.composition) equivalent = true;
      if(!equivalent&&composed&&process.env.ADA_COMPOSITION_BUILD){
        const migration=await readFile(join(data,'plugin-compositions/migrations',process.env.ADA_COMPOSITION_BUILD+'.json'),'utf8').then(JSON.parse).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
        if(migration?.format===1&&migration.pendingId===process.env.ADA_COMPOSITION_BUILD&&migration.compositionDigest===composed.digest&&(!migration.legacyPackage||composed.packages.some(item=>canonical(item)===canonical(migration.legacyPackage)))){
          const tree=(await run(git,['rev-parse',migration.baselineCommit+'^{tree}'],{cwd:repository,windowsHide:true})).stdout.trim();
          if(tree===migration.baselineTree)try{await run(git,['merge-base','--is-ancestor',commit,migration.baselineCommit],{cwd:repository,windowsHide:true});equivalent=true;}catch{/* An unrelated source history is not a retained baseline. */}
        }
      }
      if (!equivalent) throw new Error(`Installer source is missing Ada's adopted commit ${commit}, proposal ${manifest.proposalId}. Merge or cherry-pick the evaluated candidate, resolve conflicts, and validate the combined source before releasing. Adopted merge commits require preserved merge ancestry. Candidate worktrees and owner data were preserved.`);
    }
    adopted.push({ release: selection.current.id, commit });
  }
  return adopted;
}
