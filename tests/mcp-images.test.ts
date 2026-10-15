import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { WorkspaceFiles } from '../apps/server/src/work/files.ts';
import { stageMcpImages, type McpImageReference } from '../apps/server/src/mcp/images.ts';

function png() { const canvas = createCanvas(2, 2); canvas.getContext('2d').fillRect(0, 0, 2, 2); return canvas.toBuffer('image/png'); }
test('MCP image publication preserves exact text and structured content, returning verified references without base64', async()=>{
  const directory=await mkdtemp(join(tmpdir(),'Ada MCP image '));
  try{
    const files=new WorkspaceFiles(directory),bytes=png(),attempt=randomUUID();let admitted=0;
    const text={type:'text',text:'Exact evidence, including punctuation.'},structuredContent={answer:{count:42}},block={type:'image',mimeType:'image/png',data:bytes.toString('base64')};
    const result=await stageMcpImages(files,attempt,{content:[text,block],structuredContent},new AbortController().signal,async()=>{admitted++;return true;});
    assert.equal(result.content[0],text);assert.equal(result.structuredContent,structuredContent);assert.equal(admitted,1);
    assert.equal(JSON.stringify(result).includes(block.data),false);assert.equal(block.data,bytes.toString('base64'),'Original result is not mutated');
    const reference=result.content[1] as McpImageReference;assert.equal(reference.type,'image_reference');assert.equal(reference.bytes,bytes.length);assert.equal(reference.hash,createHash('sha256').update(bytes).digest('hex'));
    assert.deepEqual(await readFile(await files.path(reference.path)),bytes);
    await assert.rejects(stageMcpImages(files,attempt,{content:[text,block]},new AbortController().signal,async()=>true),/exist/i);
    assert.deepEqual(await readFile(await files.path(reference.path)),bytes,'Repeated staging never replaces its prior file');
  }finally{await rm(directory,{recursive:true,force:true});}
});
test('MCP image publication rejects mismatched, corrupt or unauthorized images before publication',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'Ada MCP invalid image '));
  try{
    const files=new WorkspaceFiles(directory),attempt=randomUUID(),signal=new AbortController().signal;
    for(const block of [{type:'image',mimeType:'image/jpeg',data:png().toString('base64')},{type:'image',mimeType:'image/png',data:Buffer.from([137,80,78,71,13,10,26,10]).toString('base64')},{type:'image',mimeType:'image/svg+xml',data:'PHN2Zy8+'},{type:'image',mimeType:'image/png',data:'not-base64!'}])await assert.rejects(stageMcpImages(files,attempt,{content:[block]},signal,async()=>true),/MCP image/);
    await assert.rejects(stageMcpImages(files,attempt,{content:[{type:'image',mimeType:'image/png',data:png().toString('base64')}]},signal,async()=>false),/changed before publication/);
    await assert.rejects(readFile(join(directory,'.ada-mcp',attempt,'image-1.png')),/ENOENT/);
    const controller=new AbortController();controller.abort();await assert.rejects(stageMcpImages(files,attempt,{content:[]},controller.signal,async()=>true));
  }finally{await rm(directory,{recursive:true,force:true});}
});


test('MCP embedded image resources also become verified references without publishing base64',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'Ada MCP embedded image '));
  try{
    const bytes=png(),data=bytes.toString('base64');
    const result=await stageMcpImages(new WorkspaceFiles(directory),randomUUID(),{content:[{type:'resource',resource:{uri:'fixture://image',mimeType:'image/png',blob:data}}]},new AbortController().signal,async()=>true);
    assert.equal(JSON.stringify(result).includes(data),false);
    const image=result.content[0] as McpImageReference & {sourceUri:string};assert.equal(image.sourceUri,'fixture://image');assert.equal(image.type,'image_reference');assert.deepEqual(await readFile(join(directory,image.path)),bytes);
  }finally{await rm(directory,{recursive:true,force:true});}
});
