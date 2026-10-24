import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import type {PluginInstalled,PluginSelection,PluginRef} from '../../../../packages/protocol/src/plugins.ts';
import {PluginPackages} from '../../../../packages/plugins/src/acquisition.ts';
import {canonical,digest,samePlugin,packagePath,plainObject,validDigest,pluginId} from '../../../../packages/plugins/src/identity.ts';
import {optionalJson} from '../../../../packages/plugins/src/files.ts';
import type {RuntimeMetadata} from './releases.ts';
import {verifyComposition} from './plugin-composition.ts';
import {retainedClient} from '../../../desktop/src/setup/retained-client.ts';
import {EngineState} from './engine-state.ts';
import {RuntimeReleases} from './releases.ts';

/** These bytes supply the existing client registry, never server activation or source patches. */
export async function retainedCompiledInputs(data:string,namespace:'plugins'|'desktop-plugins',selected:PluginSelection[],signal:AbortSignal,publish=false):Promise<PluginInstalled[]>{
  const client=await retainedClient(data,join(data,'app'),(await new EngineState(data).selection())?.current??null,(await new RuntimeReleases(data).selection())?.current??null);
  const metadata=await readFile(join(client.overlay??join(client.root,'resources/app'),'desktop.json'),'utf8').then(JSON.parse,error=>{if(error.code==='ENOENT')return null;throw error;});
  const refs:PluginRef[]=metadata?.availableCompiledRefs??[];
  const store=new PluginPackages(data,{namespace}),other=new PluginPackages(data,{namespace:namespace==='plugins'?'desktop-plugins':'plugins'}),result:PluginInstalled[]=[];
  for(const reference of refs){
    signal.throwIfAborted();
    const required=selected.find(item=>item.enabled&&item.package.id===reference.id);
    if(required)continue;
    let installed=await store.inspect(reference).catch(()=>null)??await other.inspect(reference).catch(()=>null);
    if(!installed){
      const host=client.pluginHostOverlay??join(client.root,'resources/plugin-host'),root=join(host,'plugins',packagePath(reference.id));
      const contents=await store.inspectFolder(root);
      if(contents.manifest.id!==reference.id||contents.manifest.version!==reference.version||digest(canonical(contents.manifest))!==reference.digest)throw new Error('The retained compiled package no longer matches its exact desktop reference.');
      installed=publish?await store.publish(contents.manifest,contents.files,{kind:'bundled',release:metadata.build.sourceHash},signal):{reference,manifest:contents.manifest,path:root,receipt:{format:1,package:reference,manifestDigest:reference.digest,origin:{kind:'bundled',release:metadata.build.sourceHash},acquiredAt:new Date(0).toISOString()}};
    }else if(publish&&installed.path.startsWith(other.root)){const contents=await other.inspectFolder(installed.path);installed=await store.publish(contents.manifest,contents.files,{kind:'bundled',release:metadata.build.sourceHash},signal);}
    if(!installed.manifest.entries?.desktop)throw new Error('A retained compiled reference has no compiled desktop entry.');
    if(result.some(item=>item.reference.id===reference.id&&!samePlugin(item.reference,reference)))throw new Error('The retained desktop requires conflicting compiled package versions.');
    result.push(installed);
  }
  return result;
}

/** Proposed release views supplement the candidate registry without selecting code or applying their patches. */
export async function incomingCompiledInputs(data:string,namespace:'plugins'|'desktop-plugins',selected:PluginSelection[],retained:PluginInstalled[],host:string,signal:AbortSignal):Promise<PluginInstalled[]>{
  const metadata=await optionalJson<RuntimeMetadata>(join(host,'runtime.json'));
  const inventory=await optionalJson<{format:number;releaseDigest:string;packages:{path:string;digest:string;role?:string}[]}>(join(host,'builtin-inventory.json'));
  if(!metadata||!validDigest(metadata.build?.sourceHash)||!Array.isArray(metadata.availableCompiledRefs)||metadata.availableCompiledRefs.length>4096||!inventory||inventory.format!==1||inventory.releaseDigest!==metadata.build.sourceHash||!Array.isArray(inventory.packages)||inventory.packages.length>4096)throw new Error('The incoming compiled package inventory is invalid.');
  if(metadata.composition)verifyComposition(metadata.composition);
  const paths=new Set<string>(),ids=new Set<string>();
  for(const entry of inventory.packages){
    if(!plainObject(entry)||typeof entry.path!=='string'||!validDigest(entry.digest)||![undefined,'compiled-only'].includes(entry.role)||paths.has(entry.path))throw new Error('The incoming compiled package inventory is inconsistent.');
    packagePath(entry.path);paths.add(entry.path);
  }
  const store=new PluginPackages(data,{namespace}),result=[...retained];
  for(const reference of metadata.availableCompiledRefs){
    signal.throwIfAborted();
    if(!plainObject(reference)||!pluginId(reference.id)||typeof reference.version!=='string'||!validDigest(reference.digest)||ids.has(reference.id))throw new Error('The incoming compiled references are inconsistent.');ids.add(reference.id);
    const entry=inventory.packages.find(item=>item.path==='plugins/'+reference.id&&item.digest===reference.digest);
    if(!entry)throw new Error('An incoming compiled reference is missing from its package inventory.');
    const compiledOnly=metadata.composition?.compiledInputs?.some(item=>samePlugin(item,reference))??false;
    if(compiledOnly!==(entry.role==='compiled-only'))throw new Error('The incoming compiled package role differs from its composition.');
    if(selected.some(item=>item.enabled&&item.package.id===reference.id)||result.some(item=>item.reference.id===reference.id))continue;
    const contents=await store.inspectFolder(join(host,entry.path));
    if(contents.manifest.id!==reference.id||contents.manifest.version!==reference.version||digest(canonical(contents.manifest))!==reference.digest||!contents.manifest.entries?.desktop)throw new Error('The incoming compiled package bytes differ from their exact reference.');
    result.push(await store.publish(contents.manifest,contents.files,{kind:'bundled',release:metadata.build.sourceHash},signal));
  }
  return result;
}
