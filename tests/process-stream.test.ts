import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { resolve } from 'node:path';

test('a decoder-tail consumer failure settles with the native cleanup proof', { timeout: 15000 }, async () => {
  const runner = new WindowsProcess(resolve('dist/server/AdaJob.exe'));
  const seen: string[] = [];
  const owned = runner.start({ attempt: randomUUID(), executable: process.execPath, cwd: resolve('.'),
    outputRetention: 'none', arguments: ['-e', 'process.stdout.write(Buffer.from([0xe2]));'] },
  new AbortController().signal, async () => true, (_channel, text) => {
    seen.push(text);
    if (text === '\ufffd') throw new Error('Fixture protocol rejected an incomplete character.');
  });
  const result = await owned.done;
  assert.ok(seen.includes('\ufffd'));
  assert.equal(result.outcome, 'failed');
  assert.equal(result.released, true, 'Consumer errors must preserve confirmed native cleanup.');
  assert.match(result.error ?? '', /output consumer failed/i);
});

test('owned persistent protocols stream beyond capture limits without accumulating retained output', {timeout:15000}, async()=>{
  const runner = new WindowsProcess(resolve('dist/server/AdaJob.exe'),64), controller=new AbortController();
  const replies: {message:string;padding:string;unicode:string}[]=[];let buffer='',diagnostics='';
  const process_=runner.start({attempt:randomUUID(),executable:process.execPath,cwd:resolve('.'),duplex:true,outputRetention:'none',arguments:['-e',
    "let b='';process.stdin.setEncoding('utf8');process.stdin.on('data',chunk=>{b+=chunk;let n;while((n=b.indexOf('\\n'))!==-1){const message=b.slice(0,n);b=b.slice(n+1);process.stdout.write(JSON.stringify({message,padding:'x'.repeat(20000),unicode:'日本語'})+'\\n');process.stderr.write('diagnostic:'+message+'\\n');}});"]},controller.signal,async()=>true,(channel,chunk)=>{
      if(channel==='stderr'){diagnostics+=chunk;return;}buffer+=chunk;let newline;while((newline=buffer.indexOf('\n'))!==-1){replies.push(JSON.parse(buffer.slice(0,newline)));buffer=buffer.slice(newline+1);}
    });
  async function until(count:number){const deadline=Date.now()+5000;while(replies.length<count){if(Date.now()>deadline)throw Error('Persistent protocol reply timed out');await new Promise(resolve=>setTimeout(resolve,10));}}
  try{
    await process_.ready;process_.write('one\n');await until(1);process_.write('two\n');await until(2);
    assert.deepEqual(replies.map(reply=>reply.message),['one','two']);assert.ok(replies.every(reply=>reply.padding.length===20000&&reply.unicode==='日本語'));
  }finally{controller.abort();}
  const result=await process_.done;assert.equal(result.released,true);assert.equal(result.stdout,'');assert.equal(result.stderr,'');assert.equal(result.truncated,false);assert.ok(result.outputBytes>40000);assert.match(diagnostics,/diagnostic:two/);
});
