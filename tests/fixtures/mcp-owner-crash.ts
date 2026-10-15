import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { McpRuntime } from '../../apps/server/src/mcp/runtime.ts';

async function main() {
  const directory=process.argv[2];if(!directory)throw Error('Missing fixture directory');
  const runtime=new McpRuntime(directory);
  void runtime.execute('crash-fixture','origin','mcp_call',{server:'fixture',tool:'echo',arguments:{message:'hang'}},new AbortController().signal,async()=>true);
  const deadline=Date.now()+5000;
  while(await readFile(join(directory,'call-started'),'utf8').catch(()=>'')!=='x'){
    if(Date.now()>deadline)throw Error('Fake MCP write did not dispatch');await new Promise(resolve=>setTimeout(resolve,10));
  }
  console.log(JSON.stringify({dispatched:true}));
  process.exit(0);
}
main().catch(error=>{console.error(error.message);process.exit(1);});
