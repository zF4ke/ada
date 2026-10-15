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
 assert.equal(selected.length, 5);
 assert.ok(Date.parse(selected[0]!.presentedAt) < now-8000);
 assert.ok(selected.some(frame => Date.parse(frame.presentedAt) >= now-8000 && Date.parse(frame.presentedAt) < now-4000));
 assert.ok(Date.parse(selected.at(-1)!.presentedAt) >= now-4000);
 assert.deepEqual(history.select(...latest), selected, 'Failed delivery must not consume history');
 history.acknowledge(latest[0].presentedAt); assert.deepEqual(history.select(...latest), []);
 now += 1000; history.add(...sample(now, 40)); now += 1000;
 assert.equal(history.select(...sample(now,250)).length, 1, 'Only newly unsent observations return');
 now += 61000; assert.equal(history.select(...sample(now,250)).length, 1, 'Unsent history remains available beyond a minute.');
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


test('bounded history preserves the session beginning, recent activity and intervening changes', () => {
 const now = 1_000_000, history = new FrameHistory(() => now);
 for (let n=0;n<600;n++) history.add(...sample(now-600000+n*1000,(n*17)%240));
 const timeline=history.timeline();
 assert.equal(timeline.length, 240);
 assert.equal(timeline[0]!.at, new Date(now-600000).toISOString());
 assert.equal(timeline.at(-1)!.at, new Date(now-1000).toISOString());
 assert.ok(history.select(...sample(now,255)).length > 20);
 const large = new FrameHistory(()=>now);
 for (let n=0;n<40;n++) { const value=sample(now-40000+n*1000,(n*50)%240); value[0].jpeg='x'.repeat(1_500_000); large.add(...value); }
 assert.ok(large.timeline().length<=21);
 assert.equal(large.timeline()[0]!.at, new Date(now-40000).toISOString());
});

test('acknowledgement marks only uploaded samples while preserving the local timeline', () => {
 const history = new FrameHistory(() => 100000);
 history.add(...sample(90000,20)); history.add(...sample(91000,120)); history.add(...sample(92000,220));
 history.acknowledge(new Date(100000).toISOString(), [sample(91000,120)[0]]);
 assert.equal(history.timeline().length, 3);
 assert.deepEqual(history.timeline().map(frame=>frame.sent), [false,true,false]);
 assert.equal(history.select(...sample(100000,255)).length, 2);
});

test('server accepts a spread of more than three historical frames older than one minute', async () => {
 let now = 100000; const screens = new SharedScreen(8000,()=>now);
 const share = screens.start({id:randomUUID(),name:'Fixture',kind:'window',startedAt:new Date(now).toISOString()});
 const pending=new AbortController(); const prior=screens.observe(pending.signal,true).catch(()=>undefined);
 for(let n=0;n<12;n++) { await screens.next(share.id,new AbortController().signal); now+=15000; }
 pending.abort(); await prior;
 const observed=screens.observe(new AbortController().signal,true);
 const request=await screens.next(share.id,new AbortController().signal); assert.ok(request);
 const history=Array.from({length:20},(_,n)=>({...sample(100001+n*4000,n)[0],jpeg:'/9j/2Q=='}));
 const latest={...sample(now,0)[0],jpeg:'/9j/2Q==',requestId:request.id,shareId:share.id,history};
 screens.deliver(latest); assert.equal((await observed).frame.history?.length,20); screens.close();
});

test('frame allowance grows with the observed period instead of staying at three images', () => {
 const now=1_000_000, history=new FrameHistory(()=>now);
 for(let n=0;n<180;n++) history.add(...sample(now-180000+n*1000,(n*19)%240));
 const latest=sample(now,255);
 const short=history.select(...latest,4), long=history.select(...latest,22);
 assert.ok(short.length<=4); assert.ok(long.length>short.length);
 assert.ok(Date.parse(long[0]!.presentedAt)<now-150000);
 assert.ok(Date.parse(long.at(-1)!.presentedAt)>now-15000);
});

test('legacy server requests select only three recent frames without discarding longer local history', () => {
 const now=1_000_000, history=new FrameHistory(()=>now);
 for(let n=0;n<180;n++)history.add(...sample(now-180000+n*1000,(n*19)%240));
 const before=history.timeline().length;
 const selected=history.select(...sample(now,255),3,now-60000);
 assert.equal(selected.length,3);
 assert.ok(selected.every(frame=>Date.parse(frame.presentedAt)>=now-60000));
 assert.equal(history.timeline().length,before);
});
