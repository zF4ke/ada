import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { SharedScreen } from '../apps/server/src/work/shared-screen.ts';

test('screen history rejects frames outside the sharing session instead of accepting them as context', async () => {
 const screens = new SharedScreen(); const share = screens.start({id:randomUUID(),name:'Fixture',kind:'window',startedAt:new Date().toISOString()});
 const abort = new AbortController(); const observation = screens.observe(abort.signal, true);
 const request = await screens.next(share.id, abort.signal); assert.ok(request);
 const current = {requestId:request.id,shareId:share.id,presentedAt:new Date().toISOString(),encodedAt:new Date().toISOString(),width:10,height:10,jpeg:'/9j/2Q=='};
 try { assert.throws(()=>screens.deliver({...current, history:[{...current,presentedAt:'2000-01-01T00:00:00Z'}]} as typeof current), /history|stale/i); }
 finally { abort.abort(); await observation.catch(()=>undefined); screens.close(); }
});
import { FrameHistory } from '../apps/desktop/src/renderer/frame-history.ts';
import type { ScreenFrame } from '../packages/protocol/src/screen-sharing.ts';
const sample = (time: number, value: number): [ScreenFrame, Uint8Array] => [{ presentedAt: new Date(time).toISOString(), encodedAt: new Date(time).toISOString(), width: 100, height: 100, jpeg: `image-${time}` }, new Uint8Array(16).fill(value)];

test('unsent history balances time coverage and visual novelty and clears only after acknowledgement', () => {
 let now = 100000; const history = new FrameHistory(() => now);
 for (let n=0;n<12;n++) { const value = sample(now - 12000 + n*1000, n*18); history.add(...value); history.add(value[0], new Uint8Array(16).fill(n*18+1)); }
 const latest = sample(now, 250);
 const selected = history.select(...latest);
 assert.equal(selected.length, 3);
 assert.ok(Date.parse(selected[0]!.presentedAt) < now-8000);
 assert.ok(Date.parse(selected[1]!.presentedAt) >= now-8000 && Date.parse(selected[1]!.presentedAt) < now-4000);
 assert.ok(Date.parse(selected[2]!.presentedAt) >= now-4000);
 assert.deepEqual(history.select(...latest), selected, 'Failed delivery must not consume history');
 history.acknowledge(latest[0].presentedAt); assert.deepEqual(history.select(...latest), []);
 now += 1000; history.add(...sample(now, 40)); now += 1000;
 assert.equal(history.select(...sample(now,250)).length, 1, 'Only newly unsent observations return');
 now += 61000; assert.deepEqual(history.select(...sample(now,250)), []);
});

test('near-identical frames do not fill history and a repeated latest scene does not erase an intervening change', () => {
 const history = new FrameHistory(() => 100000);
 history.add(...sample(90000,20)); history.add(...sample(91000,21)); history.add(...sample(92000,120)); history.add(...sample(93000,20));
 const selected = history.select(...sample(100000,20));
 assert.deepEqual(selected.map(frame=>frame.jpeg), ['image-92000']);
});

test('the server accepts an ordered history only when requested and retains the latest frame separately', async () => {
 let now = Date.now(); const screens = new SharedScreen(8000,()=>now);
 const share = screens.start({id:randomUUID(),name:'Fixture',kind:'window',startedAt:new Date(now).toISOString()});
 now += 5000;
 const observed = screens.observe(new AbortController().signal,true);
 const request = await screens.next(share.id,new AbortController().signal); assert.ok(request?.includeHistory);
 const prior = {...sample(now-2000,0)[0],jpeg:'/9j/2Q=='};
 const latest = {...sample(now,0)[0],jpeg:'/9j/2Q==',requestId:request.id,shareId:share.id,history:[prior]};
 screens.deliver(latest);
 const result=await observed; assert.equal(result.frame.history?.length,1); assert.equal(result.frame.presentedAt,latest.presentedAt);
 screens.close();
});


test('history evicts old samples and large images within its local count and byte limits', () => {
 const now = 100000, history = new FrameHistory(() => now);
 for (let n=0;n<40;n++) history.add(...sample(now-40000+n*1000,(n*17)%240));
 assert.ok(history.select(...sample(now,255)).every(frame=>Date.parse(frame.presentedAt)>=now-24000));
 const large = new FrameHistory(()=>now);
 for (let n=0;n<4;n++) { const value=sample(now-4000+n*1000,n*50); value[0].jpeg='x'.repeat(1_500_000); large.add(...value); }
 const chosen=large.select(...sample(now,255));
 assert.ok(chosen.length<=2); assert.ok(chosen.every(frame=>Date.parse(frame.presentedAt)>=now-2000));
});
