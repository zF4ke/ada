import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {CodexRoute} from '../apps/server/src/codex/route.ts';
import type {CodexClient} from '../apps/server/src/codex/client.ts';

test('Codex publication identity ignores only exhausted quota while dispatch, account and model gates remain strict',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'Ada Codex identity '));let allowed=true,listed=true,account='chatgpt',clock=1000;
 const client={request:async(method:string)=>{
  if(method==='account/read')return{account:{type:account,planType:'fixture'}};
  if(method==='model/list')return{data:listed?[{id:'gpt-6.1-sol',model:'gpt-6.1-sol',displayName:'Fixture',inputModalities:['text']}]:[],nextCursor:null};
  if(method==='account/rateLimits/read')return{rateLimits:{},ordinaryUsageAllowed:allowed};
  throw Error('Unexpected fixture request');
 },close:async()=>{}} as unknown as CodexClient;
 const route=new CodexRoute(directory,async()=>client,()=>clock++),model='codex/gpt-6.1-sol';
 const identity=()=>{const{observedAt:_observed,...metadata}=route.publicationMetadata(model);return metadata;};
 try{
  await route.refresh();const before=identity();assert.equal(route.state().available,true);await route.admit(model,{images:false});
  allowed=false;await route.refresh();assert.equal(route.state().available,false);assert.deepEqual(identity(),before);
  await assert.rejects(route.admit(model,{images:false}),/allowance.*exhausted/);
  listed=false;await route.refresh();assert.throws(identity);
  listed=true;account='apiKey';await route.refresh();assert.throws(identity,/Sign in/);
 }finally{await route.adapter.close();await rm(directory,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
});
