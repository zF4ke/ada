import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdir,mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {writeInstallation,defaultInstallation} from '../apps/desktop/src/installation.ts';
import {PluginSelections} from '../packages/plugins/src/state.ts';
import {SetupPluginPreparation} from '../apps/desktop/src/setup/plugin-upgrade.ts';

test('missing offline upgrade inputs fail before shutdown or selection changes',async()=>{
  const root=await mkdtemp(join(tmpdir(),'Ada offline plugin upgrade ')),data=join(root,'home'),source=join(root,'incoming'),id=randomUUID();
  await mkdir(join(data,'app/resources/server'),{recursive:true});await mkdir(join(source,'resources/server'),{recursive:true});
  const old={build:{version:'0.15.11',commit:'a'.repeat(40),sourceHash:'a'.repeat(64)}};
  await writeFile(join(data,'app/resources/server/runtime.json'),JSON.stringify(old));await writeFile(join(data,'app/Ada.exe'),'Keep current executable.');await writeInstallation(data,defaultInstallation);const installation=await readFile(join(data,'installation.json'),'utf8');
  await writeFile(join(source,'resources/server/runtime.json'),JSON.stringify({build:{version:'0.15.11',commit:'b'.repeat(40),sourceHash:'b'.repeat(64)}}));
  try{
    const result=await promisify(execFile)(process.execPath,[join(__dirname,'../server/plugin-upgrade-worker.cjs'),source,data,'plugins',id],{windowsHide:true,timeout:30000,maxBuffer:1_000_000});
    const states=result.stdout.trim().split('\n').map(line=>JSON.parse(line));assert.equal(states.at(-1).status,'failed');assert.match(states.at(-1).error,/offline source\/build kit is missing/);
    assert.equal(await readFile(join(data,'app/Ada.exe'),'utf8'),'Keep current executable.');assert.equal(await readFile(join(data,'installation.json'),'utf8'),installation);
    for(const path of ['plugins/selection.json','desktop-plugins/selection.json','runtime-releases/active.json','engine-releases/active.json'])await assert.rejects(readFile(join(data,path)),/ENOENT/);
    assert.equal(JSON.parse(await readFile(join(data,'plugin-compositions/setup-preparations',id+'.json'),'utf8')).status,'failed');
  }finally{assert.equal(dirname(resolve(root)),resolve(tmpdir()));await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('Setup cancels its retained blocked pending without a library and preserves a newer same-generation request',async()=>{
  const data=await mkdtemp(join(tmpdir(),'Ada Setup pending cancellation ')),selections=new PluginSelections(data,'a'.repeat(64)),id=randomUUID();
  try{
    const pending=(await selections.prepare(0,[],'build')).pending!;await selections.block(0,pending.id,'Retained missing dependency.');
    await mkdir(join(data,'plugin-compositions/setup-preparations'),{recursive:true});await writeFile(join(data,'plugin-compositions/setup-last.json'),JSON.stringify({id}));
    const state={id,status:'failed',progress:null,pendingChange:{namespace:'plugins',pendingId:pending.id,generation:0}};
    await writeFile(join(data,'plugin-compositions/setup-preparations',id+'.json'),JSON.stringify(state));
    const cancelled=await new SetupPluginPreparation(data,data).cancel();assert.equal(cancelled!.status,'cancelled');assert.equal((await selections.read()).pending,null);
    const newer=(await selections.prepare(0,[],'build')).pending!;await writeFile(join(data,'plugin-compositions/setup-preparations',id+'.json'),JSON.stringify(state));
    await assert.rejects(new SetupPluginPreparation(data,data).cancel(),/pending composition changed/);assert.equal((await selections.read()).pending!.id,newer.id);
  }finally{assert.equal(dirname(resolve(data)),resolve(tmpdir()));await rm(data,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});

test('Setup discards a completed preparation after adoption without touching the active selection',async()=>{
  const data=await mkdtemp(join(tmpdir(),'Ada Setup adopted preparation ')),selections=new PluginSelections(data,'a'.repeat(64)),id=randomUUID();
  try{
    const pending=(await selections.prepare(0,[],'build')).pending!;
    const state={id,status:'ready',progress:null,pendingChange:{namespace:'plugins',pendingId:pending.id,generation:0}};
    await mkdir(join(data,'plugin-compositions/setup-preparations'),{recursive:true});await writeFile(join(data,'plugin-compositions/setup-last.json'),JSON.stringify({id}));
    await writeFile(join(data,'plugin-compositions/setup-preparations',id+'.json'),JSON.stringify(state));
    await selections.commit(0,pending.id,{releaseDigest:'b'.repeat(64),buildCompositionDigest:'c'.repeat(64)});
    const before=await readFile(join(data,'plugins/selection.json'));
    assert.equal((await new SetupPluginPreparation(data,data).cancel())!.status,'cancelled');
    assert.deepEqual(await readFile(join(data,'plugins/selection.json')),before);
    const newer=(await selections.prepare(1,[],'build')).pending!;
    await writeFile(join(data,'plugin-compositions/setup-preparations',id+'.json'),JSON.stringify(state));
    await assert.rejects(new SetupPluginPreparation(data,data).cancel(),/pending composition changed/);
    assert.equal((await selections.read()).pending!.id,newer.id);
  }finally{assert.equal(dirname(resolve(data)),resolve(tmpdir()));await rm(data,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
});
