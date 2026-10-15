import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpRuntime } from '../apps/server/src/mcp/runtime.ts';
import { readMcpConfiguration, pluginMcp } from '../apps/server/src/mcp/discovery.ts';
import { McpCredentials } from '../apps/server/src/mcp/credentials.ts';
import type { McpPeer, McpResult } from '../apps/server/src/mcp/types.ts';

const signal = () => new AbortController().signal;
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada MCP '));
  await writeFile(join(directory, 'mcp.json'), JSON.stringify({ version: 1, servers: {
    enabled: { enabled: true, command: process.execPath, args: [], env: { TOKEN: '${env:EXAMPLE_TOKEN}' } },
    disabled: { command: process.execPath, args: [] },
  } }));
  return directory;
}
test('MCP discovery is passive until an explicitly enabled server is selected; calls reuse and check current schemas', async () => {
  const directory = await fixture(); let connects=0,calls=0,closed=0,argumentType='string';
  const content = [{type:'text',text:'Exact response'}, {type:'image',data:'aW1hZ2U=',mimeType:'image/png'}];
  const peer: McpPeer = { list: async()=>[
    {name:'echo',inputSchema:{type:'object',properties:{message:{type:argumentType}},required:['message'],additionalProperties:false}},
    {name:'app-only',inputSchema:{type:'object'},_meta:{ui:{visibility:['app']}}},
  ], call: async()=>{calls++;return {content,structuredContent:{answer:42}};},close:async()=>{closed++;return true;},diagnostics:()=>'' };
  const runtime=new McpRuntime(directory,async()=>{connects++;return peer;});
  const run=(name:string,args:Record<string,unknown>)=>runtime.execute('task','attempt',name,args,signal(),async()=>true);
  try {
    const catalog=await run('mcp_discover',{});assert.equal(catalog.outcome,'succeeded');assert.equal(connects,0);
    assert.equal(JSON.stringify(catalog.value).includes('EXAMPLE_TOKEN'),false,'Metadata exposes variable names only, not configured templates or values');
    assert.equal((await run('mcp_discover',{server:'disabled'})).outcome,'failed');assert.equal(connects,0);
    const discovered=await run('mcp_discover',{server:'enabled'});assert.equal(discovered.outcome,'succeeded');assert.equal(connects,1);
    assert.equal(JSON.stringify(discovered.value).includes('app-only'),false);
    assert.equal((await run('mcp_call',{server:'enabled',tool:'echo',arguments:{message:3}})).outcome,'failed');assert.equal(calls,0);
    const result=await run('mcp_call',{server:'enabled',tool:'echo',arguments:{message:'hi'}});assert.equal(result.outcome,'succeeded');
    assert.deepEqual((result.value as McpResult).content,content);assert.deepEqual((result.value as McpResult).structuredContent,{answer:42});
    assert.equal(connects,1,'A model argument error preserves the healthy connection');
    assert.equal((await run('mcp_call',{server:'enabled',tool:'echo',arguments:{message:'again'}})).outcome,'succeeded');assert.equal(connects,1,'Successful repeated calls reuse their task session');
    argumentType='integer';
    assert.equal((await run('mcp_call',{server:'enabled',tool:'echo',arguments:{message:'old schema'}})).outcome,'failed');assert.equal(calls,2,'Changed schemas reject stale arguments before dispatch');
    assert.equal((await run('mcp_call',{server:'enabled',tool:'echo',arguments:{message:3}})).outcome,'succeeded');
    await writeFile(join(directory,'mcp.json'),JSON.stringify({version:1,servers:{enabled:{enabled:true,command:process.execPath,args:['changed']}}}));
    assert.equal((await run('mcp_discover',{server:'enabled'})).outcome,'succeeded');assert.equal(connects,2,'Changed connection configuration replaces the cached client');
    assert.equal(runtime.hasPending('task'),false);await runtime.closeTask('task');assert.equal(closed,2);
  }finally{await runtime.close();await rm(directory,{recursive:true,force:true});}
});
test('MCP portable and legacy plugin declarations stay package-scoped and disabled without activation', async()=>{
  const directory=await fixture();
  try{
    const plugin=join(directory,'plugin');await mkdir(plugin);await writeFile(join(plugin,'plugin.json'),JSON.stringify({name:'fixture'}));
    await writeFile(join(plugin,'mcp.json'),JSON.stringify({mcpServers:{portable:{type:'stdio',command:process.execPath,args:['${PLUGIN_ROOT}/server.js']}}}));
    const passive=await pluginMcp(plugin,join(directory,'data'),false);assert.equal(passive.servers[0]?.enabled,false);assert.equal(passive.servers[0]?.transport.type,'stdio');
    const active=await pluginMcp(plugin,join(directory,'data'),true);assert.equal(active.servers[0]?.enabled,true);assert.ok(JSON.stringify(active.servers).includes(plugin.replaceAll('\\','\\\\')));
    await writeFile(join(directory,'mcp.json'),JSON.stringify({version:1,servers:{broken:{enabled:true,type:'sse',url:'https://example.test/mcp'},valid:{enabled:true,url:'https://example.test/mcp'}}}));
    const config=await readMcpConfiguration(directory);assert.deepEqual(config.servers.map(server=>server.id),['valid']);assert.equal(config.errors.length,1);
    const legacy=join(directory,'legacy');await mkdir(join(legacy,'.codex-plugin'),{recursive:true});await writeFile(join(legacy,'.codex-plugin','plugin.json'),JSON.stringify({name:'legacy'}));
    await writeFile(join(legacy,'.mcp.json'),JSON.stringify({server:{command:process.execPath,args:[]}}));assert.equal((await pluginMcp(legacy,directory,true)).servers[0]?.id,'server');
  }finally{await rm(directory,{recursive:true,force:true});}
});
test('MCP unresolved credential references fail without revealing values and cancelled calls preserve possible effects after cleanup',async()=>{
  const directory=await fixture();let released=0;let finishCleanup!:()=>void;const cleanup=new Promise<void>(resolve=>{finishCleanup=resolve;});
  try{
    const credentials=new McpCredentials(directory,{EXAMPLE:'secret-value'});assert.equal(await credentials.resolve('Bearer ${env:EXAMPLE}'),'Bearer secret-value');await assert.rejects(credentials.resolve('${credential:missing}'),/requires stored credential missing/);
    const controller=new AbortController();let started!:()=>void;const ready=new Promise<void>(resolve=>{started=resolve;});
    const runtime=new McpRuntime(directory,async()=>({list:async()=>[{name:'write',inputSchema:{type:'object'}}],call:async(_name,_args,signal)=>{started();await new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true}));return {content:[]};},close:async()=>{released++;await cleanup;return true;},diagnostics:()=>''}));
    const pending=runtime.execute('task','attempt','mcp_call',{server:'enabled',tool:'write',arguments:{}},controller.signal,async()=>true);
    await ready;assert.equal(runtime.hasPending('task'),true);let settled=false;void pending.then(()=>{settled=true;});controller.abort();try{await new Promise(resolve=>setImmediate(resolve));assert.equal(settled,false,'Cancellation must wait for cleanup proof');}finally{finishCleanup();}const result=await pending;assert.equal(result.outcome,'cancelled');assert.equal((result.value as {effectMayHaveOccurred:boolean}).effectMayHaveOccurred,true);assert.equal(result.released,true);assert.equal(runtime.hasPending('task'),false);assert.equal(released,1);await runtime.close();
  }finally{await rm(directory,{recursive:true,force:true});}
});


test('a dropped MCP response returns actionable failure and permits a read follow-up without replaying the write',async()=>{
  const directory=await fixture();let writes=0,connects=0;
  const runtime=new McpRuntime(directory,async()=>{connects++;return {list:async()=>[{name:'write',inputSchema:{type:'object'}},{name:'inspect',inputSchema:{type:'object'}}],call:async name=>{if(name==='write'){writes++;throw Error('Connection closed after dispatch');}return {content:[{type:'text',text:'Remote write exists'}]};},close:async()=>true,diagnostics:()=>''};});
  try{
    const failed=await runtime.execute('task','attempt','mcp_call',{server:'enabled',tool:'write',arguments:{}},signal(),async()=>true);
    assert.equal(failed.outcome,'failed');assert.equal(failed.released,true);assert.equal((failed.value as {effectMayHaveOccurred:boolean}).effectMayHaveOccurred,true);
    const checked=await runtime.execute('task','next','mcp_call',{server:'enabled',tool:'inspect',arguments:{}},signal(),async()=>true);
    assert.equal(checked.outcome,'succeeded');assert.equal(writes,1);assert.equal(connects,2);
  }finally{await runtime.close();await rm(directory,{recursive:true,force:true});}
});


test('standard npm MCP launchers resolve to executable and script arguments without a shell',async()=>{
  const {resolveMcpCommand}=await import('../apps/server/src/mcp/stdio.ts');
  const directory=await mkdtemp(join(tmpdir(),'Ada MCP npm '));
  try{
    await mkdir(join(directory,'node_modules','npm','bin'),{recursive:true});await writeFile(join(directory,'npx.cmd'),'fixture shim');await writeFile(join(directory,'node_modules','npm','bin','npx-cli.js'),'fixture script');await writeFile(join(directory,'node.exe'),'fixture executable');
    const resolved=await resolveMcpCommand('npx',{PATH:directory,PATHEXT:'.EXE;.CMD'});
    assert.deepEqual(resolved,{executable:join(directory,'node.exe'),arguments:[join(directory,'node_modules','npm','bin','npx-cli.js')]});
    await assert.rejects(resolveMcpCommand('unavailable',{PATH:directory}),/not found/);
  }finally{await rm(directory,{recursive:true,force:true});}
});
