import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForServerExit, serverShutdownPolicy } from '../packages/protocol/src/shutdown.ts';

test('authenticated shutdown waits through storage reclamation beyond the former fifteen-second cutoff',async()=>{
 let elapsed=0,progress=0;
 const stopped=await waitForServerExit(()=>elapsed<25_000,async milliseconds=>{elapsed+=milliseconds;},()=>{progress++;});
 assert.equal(stopped,true,'A server finishing its verified storage copy must not trigger an update failure after fifteen seconds.');
 assert.equal(elapsed,25_000);assert.ok(progress>=2);
});

test('shutdown wait is bounded and its command budget includes authenticated HTTP calls',async()=>{
 let elapsed=0;
 assert.equal(await waitForServerExit(()=>true,async milliseconds=>{elapsed+=milliseconds;}),false);
 assert.equal(elapsed,serverShutdownPolicy.waitMs);
 assert.ok(serverShutdownPolicy.commandMs>=serverShutdownPolicy.waitMs+20_000);
 assert.equal(await waitForServerExit(()=>false,async()=>{throw new Error('No wait is needed.');}),true);
});
