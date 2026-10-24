import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, cp, symlink } from 'node:fs/promises';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { PluginPackages } from '../packages/plugins/src/acquisition.ts';
import { PluginSelections } from '../packages/plugins/src/state.ts';
import { validateManifest } from '../packages/plugins/src/manifest.ts';
import { resolvePlugins } from '../packages/plugins/src/resolution.ts';
import { PluginCompositionAssembler, compositionGit, verifyComposition } from '../apps/server/src/self-change/plugin-composition.ts';
import { PluginCompositionHandoff } from '../apps/server/src/self-change/plugin-handoff.ts';
import type { PluginPatch, PluginSelection } from '../packages/protocol/src/plugins.ts';
import type { ChangeProposal } from '../packages/protocol/src/self-change.ts';
import { prepareLocalSourcePatches, retainSourceDifference } from '../apps/server/src/self-change/local-source-patches.ts';
import { WindowsProcess, type ProcessRequest } from '../apps/server/src/work/process.ts';
import {retainedCompiledInputs} from '../apps/server/src/self-change/compiled-inputs.ts';

const exec = promisify(execFile), signal = () => new AbortController().signal;
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const baseCore = 'export const behavior = "base";\n', baseUI = 'export const label = "base";\n';
async function fixture(run: (f: { root: string; data: string; repository: string; commit: string; packages: PluginPackages }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'Ada plugin composition ')), repository = join(root, 'upstream'), data = join(root, 'data');
  await mkdir(join(repository, 'apps/server'), { recursive: true }); await mkdir(join(repository, 'apps/desktop'), { recursive: true }); await mkdir(data);
  await writeFile(join(repository, 'apps/server/core.ts'), baseCore); await writeFile(join(repository, 'apps/desktop/view.ts'), baseUI);
  await writeFile(join(repository, 'package.json'), '{"name":"ada","version":"0.15.11"}\n'); await writeFile(join(repository, 'package-lock.json'), '{"lockfileVersion":3}\n');
  const git = async (...args: string[]) => (await exec('git', ['-c', 'core.autocrlf=false', ...args], { cwd: repository, windowsHide: true })).stdout.trim();
  await git('init'); await git('add', '--all'); await git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'Initial source');
  try { await run({ root, data, repository, commit: await git('rev-parse', 'HEAD'), packages: new PluginPackages(data) }); }
  finally { assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith('Ada plugin composition ')); await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
}
async function publish(packages: PluginPackages, id: string, bytes: Buffer, patch?: PluginPatch, after: string[] = []) {
  const manifest = validateManifest({ format: 1, id, version: '1.0.0', name: id, description: 'Synthetic composition fixture.', license: 'MIT', engines: { ada: '*', pluginApi: '*' }, hosts: ['server', 'desktop'], dependencies: {}, conflicts: [], after, grants: [],
    files: [{ path: patch?.path ?? 'readme.txt', sha256: sha(bytes), bytes: bytes.length }], contributes: { ...(patch ? { patches: [patch] } : {}) } });
  return packages.publish(manifest, new Map([[patch?.path ?? 'readme.txt', bytes]]), { kind: 'local', path: 'synthetic-fixture' }, signal());
}
test('a real core and renderer patch rebuilds from upstream; disable restores both and compatible updates retain it', async () => fixture(async f => {
  const core = 'export const behavior = "patched";\n', ui = 'export const label = "patched";\n';
  await writeFile(join(f.repository, 'apps/server/core.ts'), core); await writeFile(join(f.repository, 'apps/desktop/view.ts'), ui);
  const patch = Buffer.from(await compositionGit(f.repository, ['diff', '--binary', '--full-index'], signal()));
  await writeFile(join(f.repository, 'apps/server/core.ts'), baseCore); await writeFile(join(f.repository, 'apps/desktop/view.ts'), baseUI);
  const installed = await publish(f.packages, 'fixture.behavior', patch, { id: 'behavior', path: 'change.diff', inputs: [{ path: 'apps/server/core.ts', sha256: sha(baseCore) }, { path: 'apps/desktop/view.ts', sha256: sha(baseUI) }],
    outputs: [{ path: 'apps/server/core.ts', sha256: sha(core) }, { path: 'apps/desktop/view.ts', sha256: sha(ui) }] });
  const desired = [{ package: installed.reference, enabled: true, grants: [], grantRevision: 1 }], plan = resolvePlugins(desired, [installed], '0.15.11');
  const assembler = new PluginCompositionAssembler(f.data), input = { repository: f.repository, upstreamCommit: f.commit, baselineCommit: f.commit, plan, clientContract: 'client-v1', serverContract: 'server-v1' };
  const selected = await assembler.assemble({ ...input, candidate: join(f.data, 'selected') }, signal());
  assert.equal(await readFile(join(selected.candidate, 'apps/server/core.ts'), 'utf8'), core); assert.equal(await readFile(join(selected.candidate, 'apps/desktop/view.ts'), 'utf8'), ui);
  assert.equal(selected.patches.length, 1); verifyComposition(selected.composition);
  await compositionGit(selected.candidate, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'Selected composition'], signal());
  const running = (await compositionGit(selected.candidate, ['rev-parse', 'HEAD'], signal())).trim();
  const disabled = await assembler.assemble({ ...input, baselineCommit: running, candidate: join(f.data, 'disabled'), plan: resolvePlugins([], [], '0.15.11') }, signal());
  assert.equal(await readFile(join(disabled.candidate, 'apps/server/core.ts'), 'utf8'), baseCore); assert.equal(await readFile(join(disabled.candidate, 'apps/desktop/view.ts'), 'utf8'), baseUI);
  assert.equal(disabled.baselineCommit, running); assert.equal(disabled.composition.upstream.commit, f.commit);
  await writeFile(join(f.repository, 'apps/server/unrelated.ts'), 'export const update = true;\n'); await compositionGit(f.repository, ['add', '--all'], signal());
  await compositionGit(f.repository, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'Compatible upstream update'], signal());
  const newer = (await compositionGit(f.repository, ['rev-parse', 'HEAD'], signal())).trim();
  const upgraded = await assembler.assemble({ ...input, upstreamCommit: newer, baselineCommit: running, candidate: join(f.data, 'upgraded') }, signal());
  assert.equal(await readFile(join(upgraded.candidate, 'apps/server/core.ts'), 'utf8'), core); assert.equal(upgraded.composition.upstream.commit, newer);
  await writeFile(join(f.repository, 'apps/server/core.ts'), 'export const changedBase = true;\n'); await compositionGit(f.repository, ['add', '--all'], signal());
  await compositionGit(f.repository, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'Incompatible upstream update'], signal());
  const incompatible = (await compositionGit(f.repository, ['rev-parse', 'HEAD'], signal())).trim();
  await assert.rejects(() => assembler.assemble({ ...input, upstreamCommit: incompatible, candidate: join(f.data, 'incompatible') }, signal()), /current release remains selected.*Base\/current\/proposed/);
  assert.equal(await readFile(join(selected.candidate, 'apps/server/core.ts'), 'utf8'), core);
}));

test('competing overlays require explicit integration and exact intermediate inputs', async () => fixture(async f => {
  const first = Buffer.from('export const behavior = "one";\n'), second = Buffer.from('export const behavior = "two";\n');
  const one = await publish(f.packages, 'fixture.one', first, { id: 'overlay', kind: 'overlay', path: 'replacement.ts', inputs: [{ path: 'apps/server/core.ts', sha256: sha(baseCore) }], outputs: [{ path: 'apps/server/core.ts', sha256: sha(first) }] });
  const two = await publish(f.packages, 'fixture.two', second, { id: 'overlay', kind: 'overlay', path: 'replacement.ts', inputs: [{ path: 'apps/server/core.ts', sha256: sha(first) }], outputs: [{ path: 'apps/server/core.ts', sha256: sha(second) }], after: ['fixture.one:overlay'] }, ['fixture.one']);
  const selected = [one, two].map(item => ({ package: item.reference, enabled: true, grants: [], grantRevision: 1 }));
  const input = { repository: f.repository, upstreamCommit: f.commit, baselineCommit: f.commit, clientContract: 'v1', serverContract: 'v1' };
  await assert.rejects(() => new PluginCompositionAssembler(f.data).assemble({ ...input, candidate: join(f.data, 'conflict'), plan: resolvePlugins(selected, [one, two], '0.15.11') }, signal()), /explicit integration revision/);
}));

test('interrupted selection handoffs restore exact packages and both compatible release bases without touching facts', async () => fixture(async f => {
  const installed = await publish(f.packages, 'fixture.runtime', Buffer.from('Fixture runtime package.'));
  const selections = new PluginSelections(f.data, 'a'.repeat(64)), desired: PluginSelection[] = [{ package: installed.reference, enabled: true, grants: [], grantRevision: 1 }];
  const prepared = await selections.prepare(0, desired, 'build');
  const request = { id: randomUUID(), taskId: null, createdAt: new Date().toISOString(), mode: 'adopt' as const, target: { id: randomUUID(), hash: 'b'.repeat(64) }, expected: null, reason: 'Synthetic handoff.',
    pluginComposition: { pendingId: prepared.pending!.id, expectedGeneration: 0, desired, buildCompositionDigest: 'c'.repeat(64) } };
  const handoff = new PluginCompositionHandoff(f.data, 'a'.repeat(64)); await handoff.prepare(request);
  await writeFile(join(f.data, 'newer-facts.txt'), 'Keep facts written after staging.');
  await handoff.select(request.id);
  assert.equal((await selections.read()).active.releaseDigest, request.target.hash);
  let restoredCode = false; await new PluginCompositionHandoff(f.data, 'a'.repeat(64)).recover(async () => { restoredCode = true; });
  assert.equal(restoredCode, true); assert.equal((await selections.read()).active.releaseDigest, 'a'.repeat(64)); assert.equal((await selections.read()).active.packages.length, 0);
  assert.equal(await readFile(join(f.data, 'newer-facts.txt'), 'utf8'), 'Keep facts written after staging.'); assert.equal((await handoff.read(request.id))!.phase, 'restored');
}));

test('a changed desired generation cannot be adopted after preparation', async () => fixture(async f => {
  const selections = new PluginSelections(f.data, 'a'.repeat(64)), state = await selections.prepare(0, [], 'build');
  const request = { id: randomUUID(), taskId: null, createdAt: new Date().toISOString(), mode: 'adopt' as const, target: { id: randomUUID(), hash: 'b'.repeat(64) }, expected: null, reason: 'Synthetic stale handoff.',
    pluginComposition: { pendingId: state.pending!.id, expectedGeneration: 0, desired: [], buildCompositionDigest: 'c'.repeat(64) } };
  const handoff = new PluginCompositionHandoff(f.data, 'a'.repeat(64)); await handoff.prepare(request); await selections.cancel(0);
  await assert.rejects(() => handoff.select(request.id), /not ready|changed/);
  assert.equal((await selections.read()).active.releaseDigest, 'a'.repeat(64));
}));

test('ordinary evaluated edits publish changed handler and renderer packages plus a reproducible core patch', async () => fixture(async f => {
  const provider = join(f.repository, 'apps/server/src/plugins/builtin/google-calendar'), desktop = join(f.repository, 'apps/desktop/src/plugins/google-calendar');
  await mkdir(provider, { recursive: true }); await mkdir(desktop, { recursive: true }); await mkdir(join(f.repository, 'scripts'));
  await cp('scripts/compile-plugin-source.mjs', join(f.repository, 'scripts/compile-plugin-source.mjs'));
  await cp('packages/plugins/src', join(f.repository, 'packages/plugins/src'), { recursive: true });
  await symlink(resolve('node_modules'), join(f.repository, 'node_modules'), 'junction');
  await writeFile(join(f.repository, '.gitignore'), 'node_modules/\n');
  await writeFile(join(provider, 'module.ts'), 'export default {handlers:{read:()=>"original handler"}};\n');
  await mkdir(join(f.repository, 'resources/prompts/integrations'), { recursive: true });
  await writeFile(join(f.repository, 'resources/prompts/integrations/google.md'), 'Original canonical package guidance.\n');
  await writeFile(join(desktop, 'index.tsx'), 'export default function Settings(){return "original settings";}\n');
  await writeFile(join(provider, 'ada-plugin.json'), canonicalFixture({ format: 1, id: 'ada.google-calendar', version: '1.0.0', name: 'Fixture', description: 'Fixture builtin package.', license: 'MIT', engines: { ada: '*', pluginApi: '*' }, hosts: ['server', 'desktop'], entries: { server: 'server.mjs', desktop: 'desktop.js' }, dependencies: {}, conflicts: [], after: [], grants: [], files: [], contributes: { guidance: [{ id: 'usage', description: 'Fixture guidance.', path: 'guidance.md', tools: [] }] } }));
  await compositionGit(f.repository, ['add', '--all'], signal()); await compositionGit(f.repository, ['-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-m', 'Add fixture provider build source'], signal());
  const upstream = (await compositionGit(f.repository, ['rev-parse', 'HEAD'], signal())).trim();
  const runCompiler = async (root: string, output: string) => exec(process.execPath, [join(root, 'scripts/compile-plugin-source.mjs'), root, 'google-calendar', output, JSON.stringify({version:'0.15.11',sourceHash:'a'.repeat(64),commit:upstream,node:process.version})], { cwd: root, windowsHide: true, maxBuffer: 8_000_000 });
  const originalOutput = join(f.root, 'original-provider'); await runCompiler(f.repository, originalOutput);
  const original = await f.packages.inspectFolder(originalOutput), installed = await f.packages.publish(original.manifest, original.files, { kind: 'bundled', release: 'a'.repeat(64) }, signal());
  const selections = new PluginSelections(f.data, 'a'.repeat(64)); await selections.initializeIfAbsent([{package:installed.reference,enabled:true,grants:[],grantRevision:1}]);
  const id = randomUUID(), workspace = join(f.data, 'self-changes', id), baseline = join(workspace, 'baseline'), candidate = join(workspace, 'candidate');
  await compositionGit(f.repository, ['worktree', 'add', '--detach', baseline, upstream], signal());
  await compositionGit(f.repository, ['worktree', 'add', '--detach', candidate, upstream], signal());
  await symlink(resolve('node_modules'), join(candidate, 'node_modules'), 'junction');
  const proposal:ChangeProposal={version:1,id,taskId:randomUUID(),createdAt:new Date().toISOString(),benefit:'Change core and provider behavior.',affectedBehavior:['Fixture behavior'],uncertainty:'Synthetic fixture.',repository:f.repository,baselineCommit:upstream,workspace,evaluator:{hash:'a'.repeat(64),bytes:0},criteria:[]};
  await writeFile(join(candidate, 'apps/server/core.ts'), 'export const behavior="owner core";\n');
  await writeFile(join(candidate, 'apps/desktop/view.ts'), 'export const label="owner renderer";\n');
  await writeFile(join(candidate, 'apps/server/src/plugins/builtin/google-calendar/module.ts'), 'export default {handlers:{read:()=>"owner handler"}};\n');
  await writeFile(join(candidate, 'apps/desktop/src/plugins/google-calendar/index.tsx'), 'export default function Settings(){return "owner settings";}\n');
  class FakeOwnedCompiler extends WindowsProcess { override async run(request:ProcessRequest) {const result=await exec(request.executable,request.arguments,{cwd:request.cwd,windowsHide:true,maxBuffer:8_000_000});return{outcome:'exited' as const,started:true,released:true,exitCode:0,stdout:result.stdout,stderr:result.stderr,outputBytes:Buffer.byteLength(result.stdout+result.stderr),truncated:false};} }
  await prepareLocalSourcePatches(f.data,proposal,new FakeOwnedCompiler(),signal(),async()=>true);
  const prepared=await selections.read(), replacement=prepared.pending!.desired.find(item=>item.package.id==='ada.google-calendar')!;
  assert.notEqual(replacement.package.digest,installed.reference.digest);assert.match(replacement.package.version,/-local\./);
  const actual=await f.packages.inspect(replacement.package);
  assert.match(await readFile(join(actual.path,'server.mjs'),'utf8'),/owner handler/);assert.match(await readFile(join(actual.path,'desktop.js'),'utf8'),/owner settings/);
  const executeModule=(bytes:string)=>import('data:text/javascript;base64,'+Buffer.from(bytes).toString('base64'));
  assert.equal((await executeModule(await readFile(join(actual.path,'server.mjs'),'utf8'))).default.handlers.read(),'owner handler');
  assert.equal((await executeModule(await readFile(join(actual.path,'desktop.js'),'utf8'))).default(),'owner settings');
  const selected=await Promise.all(prepared.pending!.desired.map(item=>f.packages.inspect(item.package)));
  const seal=JSON.parse(await readFile(join(candidate,'resources/plugin-composition.json'),'utf8'));
  const rebuilt=await new PluginCompositionAssembler(f.data).assemble({repository:f.repository,candidate:join(f.data,'rebuilt-owner-change'),upstreamCommit:upstream,baselineCommit:upstream,plan:resolvePlugins(prepared.pending!.desired,selected,'0.15.11',selected.map(item=>item.reference)),clientContract:'ada-client-v1',serverContract:'ada-server-v1'},signal());
  assert.equal(rebuilt.composition.upstream.commit,upstream);assert.equal(seal.patches.length,1);
  assert.match(await readFile(join(rebuilt.candidate,'apps/server/core.ts'),'utf8'),/owner core/);assert.match(await readFile(join(rebuilt.candidate,'apps/desktop/view.ts'),'utf8'),/owner renderer/);
  assert.equal((await executeModule(await readFile(join(rebuilt.candidate,'apps/server/core.ts'),'utf8'))).behavior,'owner core');
  assert.equal((await executeModule(await readFile(join(rebuilt.candidate,'apps/desktop/view.ts'),'utf8'))).label,'owner renderer');
  const pending=prepared.pending!.id;await prepareLocalSourcePatches(f.data,proposal,new FakeOwnedCompiler(),signal(),async()=>true);assert.equal((await selections.read()).pending!.id,pending);
  await writeFile(join(candidate, 'resources/prompts/integrations/google.md'), 'Updated canonical guidance without handler changes.\n');
  await prepareLocalSourcePatches(f.data,proposal,new FakeOwnedCompiler(),signal(),async()=>true);
  const prompted = (await selections.read()).pending!.desired.find(item => item.package.id === 'ada.google-calendar')!;
  assert.notEqual(prompted.package.digest, replacement.package.digest);
  assert.equal(await readFile(join((await f.packages.inspect(prompted.package)).path, 'guidance.md'), 'utf8'), 'Updated canonical guidance without handler changes.\n');
  await writeFile(join(candidate,'apps/server/core.ts'),'export const behavior="second owner edit";\n');
  await prepareLocalSourcePatches(f.data,proposal,new FakeOwnedCompiler(),signal(),async()=>true);
  const second=JSON.parse(await readFile(join(candidate,'resources/plugin-composition.json'),'utf8'));assert.equal(second.patches.length,3);
  assert.equal((await f.packages.inspect(installed.reference)).reference.digest,installed.reference.digest,'The original provider package remains immutable and available for rollback.');
}));
const canonicalFixture=(value:unknown)=>JSON.stringify(value);

test('legacy source differences are retained once, with upstream-equivalent bytes producing no extra package',()=>fixture(async f=>{
  await writeFile(join(f.repository,'apps/server/core.ts'),'export const behavior="legacy edit";\n');
  await compositionGit(f.repository,['add','--all'],signal());await compositionGit(f.repository,['-c','user.name=Fixture','-c','user.email=fixture@localhost','commit','-m','Legacy owner edit'],signal());
  const legacyCommit=(await compositionGit(f.repository,['rev-parse','HEAD'],signal())).trim(),empty=resolvePlugins([],[],'0.15.11');
  const current=await new PluginCompositionAssembler(f.data).assemble({repository:f.repository,candidate:join(f.data,'legacy-current'),upstreamCommit:f.commit,baselineCommit:legacyCommit,plan:empty,clientContract:'v1',serverContract:'v1'},signal());
  const proposal:ChangeProposal={version:1,id:randomUUID(),taskId:randomUUID(),createdAt:new Date().toISOString(),benefit:'Retain legacy source.',affectedBehavior:['Legacy behavior'],uncertainty:'Migration fixture.',repository:f.repository,workspace:f.data,baselineCommit:legacyCommit,evaluator:{hash:'a'.repeat(64),bytes:0},criteria:[]};
  const retained=await retainSourceDifference(f.packages,f.repository,(await compositionGit(current.candidate,['write-tree'],signal())).trim(),legacyCommit,empty,proposal,f.commit,signal());assert.ok(retained);
  const selected=[{package:retained.reference,enabled:true,grants:[],grantRevision:1}],plan=resolvePlugins(selected,[retained],'0.15.11');
  const rebuilt=await new PluginCompositionAssembler(f.data).assemble({repository:f.repository,candidate:join(f.data,'legacy-rebuilt'),upstreamCommit:f.commit,baselineCommit:legacyCommit,plan,clientContract:'v1',serverContract:'v1'},signal());
  assert.equal(await readFile(join(rebuilt.candidate,'apps/server/core.ts'),'utf8'),'export const behavior="legacy edit";\n');
  assert.equal(await retainSourceDifference(f.packages,f.repository,(await compositionGit(rebuilt.candidate,['write-tree'],signal())).trim(),legacyCommit,plan,proposal,f.commit,signal()),null);
  assert.equal(await retainSourceDifference(f.packages,f.repository,legacyCommit,legacyCommit,empty,proposal,legacyCommit,signal()),null);
}));

test('a remote client retains exact compiled bytes without applying disabled mixed-package patches or selecting server tools',()=>fixture(async f=>{
  const bytes=Buffer.from('export const behavior="disabled patch must not run";\n'),ui=Buffer.from('export default()=>"retained view";\n');
  const files=new Map([['source.ts',bytes],['desktop.js',ui]]);
  const manifest=validateManifest({format:1,id:'fixture.mixed',version:'1.0.0',name:'Mixed',description:'Mixed view and source fixture.',enabledByDefault:true,license:'MIT',engines:{ada:'*',pluginApi:'*'},hosts:['server','desktop'],entries:{desktop:'desktop.js'},dependencies:{},conflicts:[],after:[],grants:[],files:[...files].map(([path,bytes])=>({path,sha256:sha(bytes),bytes:bytes.length})),contributes:{patches:[{id:'source',kind:'overlay',path:'source.ts',inputs:[{path:'apps/server/core.ts',sha256:sha(baseCore)}],outputs:[{path:'apps/server/core.ts',sha256:sha(bytes)}]}]}});
  const mixed=await f.packages.publish(manifest,files,{kind:'local',path:f.repository},signal());
  await mkdir(join(f.data,'app/resources/app'),{recursive:true});await writeFile(join(f.data,'app/resources/app/desktop.json'),JSON.stringify({build:{sourceHash:'a'.repeat(64)},availableCompiledRefs:[mixed.reference]}));
  const disabled=[{package:mixed.reference,enabled:false,grants:[],grantRevision:1}];
  const retained=await retainedCompiledInputs(f.data,'desktop-plugins',disabled,signal(),true),desktopStore=new PluginPackages(f.data,{namespace:'desktop-plugins'});
  const assembled=await new PluginCompositionAssembler(f.data,desktopStore).assemble({repository:f.repository,candidate:join(f.data,'compiled-only'),upstreamCommit:f.commit,baselineCommit:f.commit,plan:resolvePlugins(disabled,[mixed],'0.15.11'),compiledInputs:retained,clientContract:'v1',serverContract:'v1'},signal());
  assert.equal(await readFile(join(assembled.candidate,'apps/server/core.ts'),'utf8'),baseCore);assert.deepEqual(assembled.composition.compiledInputs,[mixed.reference]);assert.deepEqual(assembled.composition.patches,[]);
  const input=JSON.parse(await readFile(join(assembled.candidate,'resources/plugin-inputs.json'),'utf8')).packages[0];assert.equal(input.role,'compiled-only');
  assert.equal((await new PluginSelections(f.data,'a'.repeat(64)).read()).active.packages.length,0,'Keeping renderer inputs never creates a local server selection.');
  const newer=await f.packages.publish({...manifest,version:'2.0.0'},files,{kind:'local',path:f.repository},signal());
  await assert.rejects(new PluginCompositionAssembler(f.data,{inspect:ref=>f.packages.inspect(ref)}).assemble({repository:f.repository,candidate:join(f.data,'conflicting-roles'),upstreamCommit:f.commit,baselineCommit:f.commit,plan:resolvePlugins([{package:newer.reference,enabled:true,grants:[],grantRevision:1}],[newer],'0.15.11',[newer.reference]),compiledInputs:[mixed],clientContract:'v1',serverContract:'v1'},signal()),/conflicting immutable package versions/);
}));
