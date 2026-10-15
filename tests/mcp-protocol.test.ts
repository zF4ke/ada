import { test } from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpRuntime } from '../apps/server/src/mcp/runtime.ts';

const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1sAAAAASUVORK5CYII=';
const tool={name:'echo',description:'Fixture echo',inputSchema:{type:'object',properties:{message:{type:'string'}},required:['message'],additionalProperties:false}};
function response(request:{id?:unknown;method?:string;params?:{protocolVersion?:string;arguments?:unknown}}){
  if(request.id===undefined)return undefined;
  const result=request.method==='initialize'?{protocolVersion:request.params?.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'Ada fake MCP',version:'1'}}
    :request.method==='tools/list'?{tools:[tool]}:{content:[{type:'text',text:JSON.stringify(request.params?.arguments)},{type:'image',mimeType:'image/png',data:png}],structuredContent:{fixture:true}};
  return {jsonrpc:'2.0',id:request.id,result};
}
test('official MCP client uses owned stdio handshake, repeated tool calls, images and confirmed cleanup', {timeout:15000}, async()=>{
  const directory=await mkdtemp(join(tmpdir(),'Ada MCP stdio '));
  const script=`const respond=${response.toString()}; const tool=${JSON.stringify(tool)},png=${JSON.stringify(png)};let buffer='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{buffer+=chunk;let index;while((index=buffer.indexOf('\\n'))!==-1){const line=buffer.slice(0,index);buffer=buffer.slice(index+1);const request=JSON.parse(line);if(request.method==='tools/call'&&request.params.arguments.message==='hang'){require('node:fs').writeFileSync('call-started','yes');continue;}const result=respond(request);if(result)process.stdout.write(JSON.stringify(result)+'\\n');}});process.stderr.write('fixture diagnostic visible\\n');`;
  await writeFile(join(directory,'mcp.json'),JSON.stringify({version:1,servers:{fixture:{enabled:true,command:process.execPath,args:['-e',script],cwd:directory}}}));
  const runtime=new McpRuntime(directory),signal=new AbortController().signal;
  try{
    const discovered=await runtime.execute('native-fixture','a','mcp_discover',{server:'fixture'},signal,async()=>true);assert.equal(discovered.outcome,'succeeded',JSON.stringify(discovered.value));
    for(const message of ['first','second']){
      const result=await runtime.execute('native-fixture','b','mcp_call',{server:'fixture',tool:'echo',arguments:{message}},signal,async()=>true);
      assert.equal(result.outcome,'succeeded',JSON.stringify(result.value));
      assert.deepEqual((result.value as {structuredContent:unknown}).structuredContent,{fixture:true});
      assert.equal((result.value as {content:{data?:string}[]}).content[1]?.data,png);
    }
    const activeRecovery=await new McpRuntime(directory).recover('native-fixture','lost',{server:'fixture',tool:'echo'});assert.equal(activeRecovery.outcome,'uncertain');assert.equal(activeRecovery.released,false,'An active owned server cannot be declared released');
    const controller=new AbortController();
    const pending=runtime.execute('native-fixture','c','mcp_call',{server:'fixture',tool:'echo',arguments:{message:'hang'}},controller.signal,async()=>true);
    const deadline=Date.now()+3000;while(await readFile(join(directory,'call-started'),'utf8').catch(()=>'')!=='yes'){if(Date.now()>deadline)throw Error('Fake MCP call did not dispatch');await new Promise(resolve=>setTimeout(resolve,10));}
    controller.abort();const cancelled=await pending;assert.equal(cancelled.outcome,'cancelled');assert.equal((cancelled.value as {effectMayHaveOccurred:boolean}).effectMayHaveOccurred,true);assert.equal(cancelled.released,true,'Cancellation waits for owned server cleanup');
    assert.equal(await runtime.closeTask('native-fixture'),true);
    const recovered=await new McpRuntime(directory).recover('native-fixture','lost',{server:'fixture',tool:'echo'});assert.equal(recovered.outcome,'failed');assert.equal(recovered.released,true);assert.equal((recovered.value as {effectMayHaveOccurred:boolean}).effectMayHaveOccurred,true);
  }finally{await runtime.close();await rm(directory,{recursive:true,force:true});}
});
test('official MCP HTTP transport redacts credentials without changing direct or embedded image bytes', {timeout:10000},async()=>{
  const directory=await mkdtemp(join(tmpdir(),'Ada MCP HTTP '));let authenticated=0;
  const server=createServer(async(request,res)=>{
    if(request.method!=='POST'){res.writeHead(405);res.end();return;}
    const chunks=[];for await(const chunk of request)chunks.push(chunk);
    const input=JSON.parse(Buffer.concat(chunks).toString());
    if(request.headers.authorization==='Bearer iVBOR')authenticated++;
    const output=input.params?.arguments?.message==='failure'?{jsonrpc:'2.0',id:input.id,error:{code:-32602,message:'Rejected Authorization Bearer iVBOR'}}:response(input);
    if (output && input.method === 'tools/call' && 'result' in output) (output.result as { content: unknown[] }).content.push({ type: 'resource', resource: { uri: 'fixture://iVBOR/image', mimeType: 'image/png', blob: png } });
    if(!output){res.writeHead(202);res.end();return;}
    res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(output));
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();assert.ok(address&&typeof address!=='string');
  await writeFile(join(directory,'mcp.json'),JSON.stringify({version:1,servers:{http:{enabled:true,url:`http://127.0.0.1:${address.port}/mcp`,headers:{Authorization:'Bearer iVBOR'}}}}));
  const runtime=new McpRuntime(directory),signal=new AbortController().signal;
  try{
    const metadata=await runtime.execute('http-fixture','a','mcp_discover',{},signal,async()=>true);assert.equal(JSON.stringify(metadata.value).includes('iVBOR'),false);
    const result=await runtime.execute('http-fixture','b','mcp_call',{server:'http',tool:'echo',arguments:{message:'HTTP'}},signal,async()=>true);assert.equal(result.outcome,'succeeded',JSON.stringify(result.value));assert.ok(authenticated>=3);
    const content = (result.value as { content: { data?: string; resource?: { blob: string; uri: string } }[] }).content;
    assert.equal(content[1]?.data, png);
    assert.equal(content[2]?.resource?.blob, png);
    assert.equal(content[2]?.resource?.uri, 'fixture://[redacted]/image');
    const failure=await runtime.execute('http-fixture','c','mcp_call',{server:'http',tool:'echo',arguments:{message:'failure'}},signal,async()=>true);assert.equal(failure.outcome,'failed');assert.equal(JSON.stringify(failure.value).includes('iVBOR'),false);assert.match(JSON.stringify(failure.value),/redacted/);
  }finally{await runtime.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(directory,{recursive:true,force:true});}
});


test('a lost MCP owner releases its real stdio job and recovery does not replay a dispatched write',{timeout:15000},async()=>{
  const directory=await mkdtemp(join(tmpdir(),'Ada MCP owner crash '));
  const script=`const respond=${response.toString()};const tool=${JSON.stringify(tool)},png=${JSON.stringify(png)};let buffer='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{buffer+=chunk;let index;while((index=buffer.indexOf('\\n'))!==-1){const request=JSON.parse(buffer.slice(0,index));buffer=buffer.slice(index+1);if(request.method==='tools/call'){require('node:fs').appendFileSync('call-started','x');continue;}const result=respond(request);if(result)process.stdout.write(JSON.stringify(result)+'\\n');}});`;
  await writeFile(join(directory,'mcp.json'),JSON.stringify({version:1,servers:{fixture:{enabled:true,command:process.execPath,args:['-e',script],cwd:directory}}}));
  const runtime=new McpRuntime(directory);
  try{
    const owner=await promisify(execFile)(process.execPath,[join(__dirname,'mcp-owner-crash.cjs'),directory],{windowsHide:true,timeout:10000});assert.equal(JSON.parse(owner.stdout).dispatched,true);
    let recovered=await runtime.recover('crash-fixture','origin',{server:'fixture',tool:'echo',arguments:{message:'hang'}});const deadline=Date.now()+5000;
    while(!recovered.released&&Date.now()<deadline){await new Promise(resolve=>setTimeout(resolve,25));recovered=await runtime.recover('crash-fixture','origin',{server:'fixture',tool:'echo'});}
    assert.equal(recovered.released,true);assert.equal(recovered.outcome,'failed');assert.equal(await readFile(join(directory,'call-started'),'utf8'),'x','Recovery never redispatches the unknown write');
  }finally{await runtime.close();await rm(directory,{recursive:true,force:true});}
});
