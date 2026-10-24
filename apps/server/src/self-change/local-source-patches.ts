import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChangeProposal } from '../../../../packages/protocol/src/self-change.ts';
import type { BuildComposition, PluginInstalled, PluginManifest, PluginSelection, PluginResolution } from '../../../../packages/protocol/src/plugins.ts';
import { PluginPackages } from '../../../../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../../../../packages/plugins/src/state.ts';
import { resolvePlugins } from '../../../../packages/plugins/src/resolution.ts';
import { canonical } from '../../../../packages/plugins/src/identity.ts';
import { atomicJson, optionalJson } from '../../../../packages/plugins/src/files.ts';
import { compositionBlob, compositionGit, PluginCompositionAssembler } from './plugin-composition.ts';
import { buildIdentity } from '../build-identity.ts';
import { processEnvironment, WindowsProcess } from '../work/process.ts';
import {retainedCompiledInputs} from './compiled-inputs.ts';

const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
export const compositionProjection = (path: string) => /^resources\/plugin-(?:composition\.json|inputs(?:\.json|\/)|selection\.json)/.test(path);
type Preparation = { pendingId: string; generation: number; tree: string; composition: BuildComposition };
const identity = (manifest: PluginManifest) => canonical({ ...manifest, version: '' });

export async function retainSourceDifference(store:PluginPackages,root:string,beforeTree:string,afterTree:string,plan:PluginResolution,proposal:ChangeProposal,upstream:string,signal:AbortSignal){
  const paths=(await compositionGit(root,['diff','--name-only','-z',beforeTree,afterTree],signal)).split('\0').filter(path=>path&&!compositionProjection(path));
  if(!paths.length)return null;
  const patch=Buffer.from(await compositionGit(root,['diff','--binary','--full-index','--no-ext-diff','--no-renames',beforeTree,afterTree,'--',...paths],signal)),inputs=[],outputs=[];
  for(const path of paths){const before=await compositionBlob(root,`${beforeTree}:${path}`,signal),after=await compositionBlob(root,`${afterTree}:${path}`,signal);inputs.push({path,sha256:before===null?null:sha(before)});outputs.push({path,sha256:after===null?null:sha(after)});}
  const id='local.change.p'+randomUUID().replaceAll('-','');
  const provenance=Buffer.from(canonical({format:1,proposalId:proposal.id,taskId:proposal.taskId,baselineCommit:proposal.baselineCommit,upstreamCommit:upstream,draftTree:afterTree,createdAt:new Date().toISOString()}));
  const files=new Map([['source.patch',patch],['provenance.json',provenance]]);
  const required=plan.packages.filter(item=>item.manifest.contributes.patches?.some(patch=>(patch.outputs??patch.inputs).some(output=>paths.includes(output.path))));
  const manifest:PluginManifest={format:1,id,name:'Local source change',description:proposal.benefit,version:'1.0.0',license:'UNLICENSED',hosts:['server','desktop'],engines:{ada:'*',pluginApi:'^1.0.0'},dependencies:Object.fromEntries(required.map(item=>[item.reference.id,'='+item.reference.version])),conflicts:[],after:plan.order,grants:[],files:[...files].map(([path,bytes])=>({path,sha256:sha(bytes),bytes:bytes.length})),contributes:{patches:[{id:'source',path:'source.patch',inputs,outputs}]}};
  return store.publish(manifest,files,{kind:'local',path:root},signal);
}

/** Turn owner edits into immutable inputs before their candidate evaluation begins. */
export async function prepareLocalSourcePatches(data: string, proposal: ChangeProposal, processes: WindowsProcess, signal: AbortSignal, authorize: () => Promise<boolean>,nodeExecutable=process.execPath) {
  if (proposal.assemblyBaseCommit) return;
  const selections = new PluginSelections(data, buildIdentity.sourceHash);
  // Historical fixtures and legacy homes acquire selections at normal plugin initialization.
  if (!await optionalJson(join(data, 'plugins/selection.json'))) return;
  const candidate = join(proposal.workspace, 'candidate'), directory = join(data, 'self-changes', proposal.id);
  const saved = await optionalJson<Preparation>(join(directory, 'local-composition.json'));
  const state = await selections.read();
  if (state.pending && state.pending.id !== saved?.pendingId) throw new Error('Another plugin composition is pending. Keep this draft and finish or cancel that composition before evaluating it.');
  await compositionGit(candidate, ['add', '--all'], signal);
  const draftTree = (await compositionGit(candidate, ['write-tree'], signal)).trim();
  if (saved?.tree === draftTree && state.pending?.id === saved.pendingId && state.pending.status === 'preparing') return;
  const changed = (await compositionGit(candidate, ['diff', '--name-only', '-z', saved?.tree ?? proposal.baselineCommit, draftTree], signal)).split('\0').filter(Boolean);
  if (!changed.length && !saved) return;
  if (changed.some(compositionProjection)) throw new Error('Generated plugin inputs or composition metadata were edited directly. Keep the draft and change package/source inputs instead.');
  const metadata = await optionalJson<{ composition?: BuildComposition }>(join(proposal.workspace, 'baseline/resources/plugin-composition.json'))
    ?? await optionalJson<{ composition?: BuildComposition }>(join(data, 'app/resources/server/runtime.json'));
  // Source seals store the composition directly; installed metadata wraps it.
  const direct = metadata && 'upstream' in metadata ? metadata as unknown as BuildComposition : metadata?.composition;
  const upstream = direct?.upstream.commit ?? proposal.baselineCommit;
  const store = new PluginPackages(data), desired: PluginSelection[] = structuredClone(state.pending?.desired ?? state.active.packages);
  const installed: PluginInstalled[] = [];
  for (const item of desired) installed.push(await store.inspect(item.package));
  const companionState=await new PluginSelections(data,buildIdentity.sourceHash,'desktop-plugins').read(),companionStore=new PluginPackages(data,{namespace:'desktop-plugins'});
  const merged=()=>{const result=structuredClone(desired);for(const item of companionState.active.packages.filter(item=>item.enabled)){const prior=result.find(own=>own.package.id===item.package.id);if(prior&&canonical(prior.package)!==canonical(item.package))throw new Error('The server and desktop require conflicting immutable package versions.');if(!prior)result.push(item);}return result;};
  for(const item of companionState.active.packages)if(!installed.some(own=>canonical(own.reference)===canonical(item.package)))installed.push(await companionStore.inspect(item.package));
  const inspect=async(reference:PluginInstalled['reference'])=>companionState.active.packages.some(item=>canonical(item.package)===canonical(reference))?companionStore.inspect(reference):store.inspect(reference);
  const artifacts = join(directory, 'local-packages', randomUUID()); await mkdir(artifacts, { recursive: true });
  for (const item of desired.filter(item => item.enabled)) {
    const name = item.package.id === 'ada.google-calendar' ? 'google-calendar' : item.package.id === 'ada.discord' ? 'discord' : null;
    const canonicalGuidance = name === 'google-calendar' ? 'resources/prompts/integrations/google.md' : name === 'discord' ? 'resources/prompts/integrations/discord.md' : undefined;
    if (!name || !changed.some(path => path.startsWith(`apps/server/src/plugins/builtin/${name}/`) || path.startsWith(`apps/desktop/src/plugins/${name}/`) || path === 'apps/server/src/plugins/builtin/support.ts' || path === canonicalGuidance)) continue;
    const output = join(artifacts, name);
    const result = await processes.run({ attempt: randomUUID(), executable: nodeExecutable, arguments: [join(candidate, 'scripts/compile-plugin-source.mjs'), candidate, name, output, JSON.stringify(buildIdentity)], cwd: candidate, environment: processEnvironment(data) }, signal, authorize);
    if (!result.released || result.outcome !== 'exited' || result.exitCode !== 0 || result.truncated) throw new Error(result.stderr || 'The edited package could not be compiled. Keep the draft and repair its package source before evaluation.');
    const compiled = await store.inspectFolder(output), prior = installed.find(value => value.reference.id === item.package.id)!;
    if (identity(compiled.manifest) === identity(prior.manifest)) continue;
    const version = compiled.manifest.version.split('-')[0] + '-local.' + sha(identity(compiled.manifest)).slice(0, 20);
    const replacement = await store.publish({ ...compiled.manifest, version }, compiled.files, { kind: 'local', path: output }, signal);
    if (item.grants.some(grant => !replacement.manifest.grants.includes(grant))) throw new Error('The edited package removed an active grant declaration. Review its grants in the plugin library before evaluating the draft.');
    item.package = replacement.reference; installed.splice(installed.indexOf(prior), 1, replacement);
  }
  // First reconstruct what the selected packages already supply. This removes legacy
  // changes only when their resulting bytes are already present in the upstream base.
  const scratch = join(directory, 'assemblies', randomUUID());
  const assembler = new PluginCompositionAssembler(data, {inspect});
  const currentPlan = resolvePlugins(merged(), installed, buildIdentity.version, installed.map(item => item.reference));
  const compiledInputs=await retainedCompiledInputs(data,'plugins',merged(),signal,true);
  await assembler.assemble({ repository: candidate, candidate: scratch, upstreamCommit: upstream, baselineCommit: proposal.baselineCommit, plan: currentPlan,compiledInputs, clientContract: 'ada-client-v1', serverContract: 'ada-server-v1' }, signal);
  const baseTree = (await compositionGit(scratch, ['write-tree'], signal)).trim();
  const local=await retainSourceDifference(store,candidate,baseTree,draftTree,currentPlan,proposal,upstream,signal);
  if(local){installed.push(local);desired.push({package:local.reference,enabled:true,grants:[],grantRevision:1});}
  if (state.pending) await selections.cancel(state.active.generation);
  const pending = (await selections.prepare(state.active.generation, desired, 'build')).pending!;
  const final = join(directory, 'assemblies', randomUUID());
  try {
    const assembled = await assembler.assemble({ repository: candidate, candidate: final, upstreamCommit: upstream, baselineCommit: proposal.baselineCommit, plan: resolvePlugins(merged(), installed, buildIdentity.version, installed.map(item => item.reference)),compiledInputs, clientContract: 'ada-client-v1', serverContract: 'ada-server-v1', selection: { pendingId: pending.id, expectedGeneration: state.active.generation, desired: pending.desired, namespace: 'plugins' } }, signal);
    const finalTree = (await compositionGit(final, ['write-tree'], signal)).trim();
    if ((await compositionGit(candidate, ['diff', '--name-only', '-z', draftTree, finalTree], signal)).split('\0').some(path => path && !compositionProjection(path))) throw new Error('The reconstructed immutable composition differs from the owner draft. Keep both retained source trees for repair.');
    await rm(join(candidate, 'resources/plugin-inputs'), { recursive: true, force: true });
    for (const path of ['plugin-inputs', 'plugin-inputs.json', 'plugin-selection.json', 'plugin-composition.json']) await cp(join(final, 'resources', path), join(candidate, 'resources', path), { recursive: true });
    await compositionGit(candidate, ['add', '--all'], signal);
    await atomicJson(join(directory, 'local-composition.json'), { pendingId: pending.id, generation: state.active.generation, tree: (await compositionGit(candidate, ['write-tree'], signal)).trim(), composition: assembled.composition } satisfies Preparation);
  } catch (error) { await selections.block(state.active.generation, pending.id, error instanceof Error ? error.message : 'Source composition failed.'); throw error; }
}
