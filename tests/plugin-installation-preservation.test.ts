import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { canonical } from '../packages/plugins/src/identity.ts';
import { PluginSelections } from '../packages/plugins/src/state.ts';
import { PluginPackages } from '../packages/plugins/src/acquisition.ts';
import type { PluginPreservationReview } from '../apps/desktop/src/setup/plugin-preservation.ts';
import { inspectPluginPreservation, commitPluginInstallation, rollbackPluginInstallation } from '../apps/desktop/src/setup/plugin-preservation.ts';

const sha=(value:string)=>createHash('sha256').update(value).digest('hex');
async function fixture(run:(data:string,source:string)=>Promise<void>,compiledOnly=false){
  const root=await mkdtemp(join(tmpdir(),'Ada plugin Setup fixture ')),data=join(root,'data'),source=join(root,'source');
  await mkdir(data);await mkdir(join(source,'resources/server/plugins/fixture'),{recursive:true});await mkdir(join(source,'resources/app'),{recursive:true});
  const path=compiledOnly?'desktop.js':'readme.txt',text=compiledOnly?'export default()=>"compiled-only fixture";':'Immutable fixture package.',manifest={format:1,id:'fixture.bundled',version:'1.0.0',name:'Fixture',description:'Bundled fixture.',enabledByDefault:true,license:'MIT',engines:{ada:'*',pluginApi:'*'},hosts:['server','desktop'],...(compiledOnly?{entries:{desktop:path}}:{}),dependencies:{},conflicts:[],after:[],grants:['network.fixture'],files:[{path,bytes:Buffer.byteLength(text),sha256:sha(text)}],contributes:{}};
  const reference={id:manifest.id,version:manifest.version,digest:sha(canonical(manifest))};
  await writeFile(join(source,'resources/server/plugins/fixture/ada-plugin.json'),canonical(manifest));await writeFile(join(source,'resources/server/plugins/fixture',path),text);
  const body={format:1,upstream:{commit:'a'.repeat(40),sourceHash:'a'.repeat(64)},packages:[reference],...(compiledOnly?{compiledInputs:[reference]}:{}),order:[reference.id],patches:[],dependencyLockDigest:'a'.repeat(64),generatedSourceDigest:'a'.repeat(64),pluginApi:1,clientContract:'v1',serverContract:'v1'};
  const metadata={build:{sourceHash:'b'.repeat(64),version:'0.15.11'},composition:{...body,digest:sha(canonical(body))},availableCompiledRefs:[]};
  for(const path of ['resources/server/runtime.json','resources/app/desktop.json'])await writeFile(join(source,path),canonical(metadata));
  await writeFile(join(source,'resources/server/builtin-inventory.json'),canonical({format:1,releaseDigest:metadata.build.sourceHash,packages:[{path:'plugins/fixture',digest:reference.digest,...(compiledOnly?{role:'compiled-only'}:{})}]}));
  try{await run(data,source);}finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
}
test('Setup journals and initializes absent namespaces before startup, then removes only unchanged bootstrap on rollback',()=>fixture(async(data,source)=>{
  const review=await inspectPluginPreservation(source,data);assert.equal(review!.namespaces.length,2);assert.ok(review!.namespaces.every(item=>item.existed===false));
  await commitPluginInstallation(source,data,review,{server:true,client:true});
  const state=await new PluginSelections(data,'b'.repeat(64)).read();assert.equal(state.active.generation,1);assert.equal(state.active.packages[0]!.package.id,'fixture.bundled');assert.deepEqual(state.active.packages[0]!.grants,['network.fixture']);
  await rollbackPluginInstallation(data,review,{server:true,client:true});
  await rollbackPluginInstallation(data,review,{server:true,client:true});
  await assert.rejects(readFile(join(data,'plugins/selection.json')),/ENOENT/);await assert.rejects(readFile(join(data,'desktop-plugins/selection.json')),/ENOENT/);
}));
test('rollback validates both namespaces before changing either and rejects same-generation pending owner changes',()=>fixture(async(data,source)=>{
  for(const namespace of ['plugins','desktop-plugins'] as const)await new PluginSelections(data,'a'.repeat(64),namespace).initializeIfAbsent([]);
  const review=await inspectPluginPreservation(source,data);await commitPluginInstallation(source,data,review,{server:true,client:true});
  const desktop=await readFile(join(data,'desktop-plugins/selection.json'),'utf8'),selections=new PluginSelections(data,'b'.repeat(64));
  await selections.prepare(2,[],'runtime');await assert.rejects(rollbackPluginInstallation(data,review,{server:true,client:true}),/changed after/);
  assert.equal(await readFile(join(data,'desktop-plugins/selection.json'),'utf8'),desktop);
}));
test('rollback is idempotent across a crash after restore CAS and preserves exact package grants',()=>fixture(async(data,source)=>{
  for(const namespace of ['plugins','desktop-plugins'] as const)await new PluginSelections(data,'a'.repeat(64),namespace).initializeIfAbsent([]);
  const review=await inspectPluginPreservation(source,data);await commitPluginInstallation(source,data,review,{server:true,client:true});
  await rollbackPluginInstallation(data,review,{server:true,client:true});const previous=await readFile(join(data,'plugins/selection.json'),'utf8');
  await rollbackPluginInstallation(data,review,{server:true,client:true});assert.equal(await readFile(join(data,'plugins/selection.json'),'utf8'),previous);
}));

test('failed startup restores staged uninstall markers and repeated recovery preserves the restored selection',()=>fixture(async(data,source)=>{
  for (const namespace of ['plugins', 'desktop-plugins'] as const) {
    const packages = new PluginPackages(data, { namespace });
    const contents = await packages.inspectFolder(join(source, 'resources/server/plugins/fixture'));
    const installed = await packages.publish(contents.manifest, contents.files, { kind: 'bundled', release: 'a'.repeat(64) }, new AbortController().signal);
    const selections = new PluginSelections(data, 'a'.repeat(64), namespace);
    const initial = await selections.initializeIfAbsent([{ package: installed.reference, enabled: true, grants: contents.manifest.grants, grantRevision: 1 }]);
    const staged = await selections.prepare(initial.active.generation, [], 'build', [installed.reference]);
    const target = { sourceHash: 'b'.repeat(64), compositionDigest: 'c'.repeat(64) };
    const review: PluginPreservationReview = { namespaces: [{ namespace, existed: true, state: staged, compatible: true, reasons: [] }], server: target, desktop: target };
    const prepared = { namespace, pendingId: staged.pending!.id, generation: staged.active.generation };
    await selections.commit(prepared.generation, prepared.pendingId, { releaseDigest: target.sourceHash, buildCompositionDigest: target.compositionDigest });
    assert.deepEqual((await selections.read()).active.uninstalled, [installed.reference]);
    const updates = { server: namespace === 'plugins', client: namespace === 'desktop-plugins' };
    await rollbackPluginInstallation(data, review, updates, prepared);
    const restored = await selections.read();
    assert.deepEqual(restored.active.packages, initial.active.packages);
    assert.equal(restored.active.uninstalled, undefined);
    assert.equal(restored.active.releaseDigest, initial.active.releaseDigest);
    await rollbackPluginInstallation(data, review, updates, prepared);
    assert.deepEqual(await selections.read(), restored);
    await packages.inspect(installed.reference);
  }
}));
test('compiled-only inputs never become fresh server defaults and role stripping fails verification',()=>fixture(async(data,source)=>{
  const review=await inspectPluginPreservation(source,data);assert.deepEqual(review!.namespaces.find(item=>item.namespace==='plugins')!.initialPackages,[]);
  const path=join(source,'resources/server/builtin-inventory.json'),inventory=JSON.parse(await readFile(path,'utf8'));delete inventory.packages[0].role;await writeFile(path,canonical(inventory));
  await assert.rejects(inspectPluginPreservation(source,data),/role differs from its sealed composition/);
},true));
