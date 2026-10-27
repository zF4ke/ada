import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const artifacts = resolve('tmp/reminder-inbox'); await mkdir(artifacts, { recursive: true });
const appSource = await readFile(resolve('apps/desktop/src/renderer/main.tsx'), 'utf8');
assert.ok(appSource.indexOf('<ReminderInbox') > appSource.indexOf('<Conversation '), 'Reminders follow the current conversation group.');
assert.match(appSource, /\[count, reminderRevision\]/, 'New reminder identities participate in the existing latest-follow effect.');
assert.match(appSource, /useLatestMessages\(\(\) => \{\s*setShowDismissed\(false\)/, 'Explicit reveals leave the dismissed-message view.');
assert.match(await readFile(resolve('apps/desktop/src/main.ts'), 'utf8'), /notice\.on\('click', \(\) => \{ navigation\.navigate\('conversation'\); view\.webContents\.send\('ada:latest-messages'\)/);
const bundle = await build({ stdin: { contents: `
import React, {useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ReminderInbox,useReminderInbox} from './apps/desktop/src/renderer/reminder-inbox.tsx';
import {useLatestMessages} from './apps/desktop/src/renderer/use-latest-messages.ts';
import {Markdown} from './apps/desktop/src/renderer/markdown.tsx';
import './apps/desktop/src/renderer/style.css';
import './apps/desktop/src/renderer/conversation.css';
const make=(id,text)=>({id,scheduleId:'recurring-schedule',dueAt:new Date(Date.UTC(2026,9,26)+Number(id.split('-')[1])*86400000).toISOString(),firedAt:new Date(0).toISOString(),text,kind:'reminder',taskId:null,acknowledgedAt:null});
window.fixture={items:Array.from({length:52},(_,i)=>make('reminder-'+i,i===51?'Review the report before the meeting.':i===50?'A long reminder '+('with details that wrap on narrow windows. '.repeat(8)):'Reminder '+i)),acks:[],fail:false,hold:false,release:undefined,latestCalls:0};
window.fixture.add=()=>window.fixture.items.push(make('reminder-52','Your newly due reminder.'));
window.ada={onLatestMessages:listener=>{window.fixture.toastClick=listener;return()=>window.fixture.toastClick=()=>{};},latestConversation:async()=>{window.fixture.latestCalls++;},recentReminders:async(before=Number.MAX_SAFE_INTEGER)=>{
 const rows=window.fixture.items.filter(item=>Number(item.id.split('-')[1])+1<before).slice().reverse(), result={items:rows.slice(0,50).reverse(),nextCursor:rows.length>50?Number(rows[49].id.split('-')[1])+1:null};
 if(window.fixture.fail)throw Error('Unavailable');
 if(window.fixture.hold){window.fixture.hold=false;await new Promise(resolve=>window.fixture.release=resolve);}
 return result;
},acknowledgeReminder:async id=>{window.fixture.acks.push(id);window.fixture.items=window.fixture.items.filter(item=>item.id!==id);return []}};
function App(){const [epoch,setEpoch]=useState(0),[dismissed,setDismissed]=useState(false);window.fixture.epoch=()=>setEpoch(value=>value+1);const inbox=useReminderInbox(true,epoch);window.fixture.dismiss=()=>inbox.dismiss();window.fixture.showDismissed=()=>setDismissed(true);
const scroll=useRef(null),follow=useRef(true),revision=inbox.page.items.map(item=>item.id).join(',');
useLatestMessages(()=>{setDismissed(false);follow.current=true;scroll.current.scrollTop=scroll.current.scrollHeight;},inbox.refresh,()=>{throw Error('Reveal failed');});
window.fixture.latest=()=>{follow.current=true;scroll.current.scrollTop=scroll.current.scrollHeight;};
window.fixture.history=()=>{follow.current=false;scroll.current.scrollTop=0;};
useEffect(()=>{if(follow.current)scroll.current.scrollTop=scroll.current.scrollHeight;},[revision,dismissed]);
useEffect(()=>{const observer=new ResizeObserver(()=>{if(follow.current)scroll.current.scrollTop=scroll.current.scrollHeight;});observer.observe(scroll.current.querySelector('.messages'));return()=>observer.disconnect();},[]);
return <main id="inbox-scroll" ref={scroll} style={{width:'100%',height:'100%',overflow:'auto'}}><ol className="messages">
{dismissed?<li data-dismissed>Dismissed messages</li>:<>
{Array.from({length:100},(_,index)=><li className="ada-response" data-chat-row key={index}><span className="response-author">Ada</span><Markdown text={'Earlier conversation message '+index}/></li>)}
<li className="ada-response reference-message"><span className="response-author">Ada</span><Markdown text="A neighboring message uses the same reading type." /></li>
<ReminderInbox inbox={inbox}/></>}</ol></main>}
createRoot(document.getElementById('root')).render(<App/>);
`, loader: 'tsx', resolveDir: process.cwd() }, bundle: true, write: false, outfile: 'reminder-fixture.js', platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.svg': 'dataurl', '.woff2': 'dataurl', '.png': 'dataurl' } });
const browser = await chromium.launch({ headless: true, ...(process.env.ADA_BROWSER_EXECUTABLE ? { executablePath: resolve(process.env.ADA_BROWSER_EXECUTABLE) } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 800 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<html><body><div id="root"></div></body></html>');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    else await page.addScriptTag({ content: file.text });
  }
  await page.waitForFunction(() => document.querySelectorAll('[data-reminder-id]').length === 50);
  const rows = page.locator('[data-reminder-id]');
  const typography = await page.evaluate(() => {
    const properties = ['fontFamily','fontSize','fontWeight','lineHeight'];
    return ['.reference-message p','.reminder-message p'].map(selector => { const style = getComputedStyle(document.querySelector(selector)); return Object.fromEntries(properties.map(key => [key,style[key]])); });
  });
  assert.deepEqual(typography[0], typography[1]);
  assert.equal(typography[1].fontWeight, '400');
  assert.equal(await rows.last().getAttribute('data-reminder-id'), 'reminder-51', 'Latest page includes the newest occurrence despite unread backlog.');
  const timestamp = rows.last().locator('time');
  assert.equal(await timestamp.getAttribute('datetime'), await page.evaluate(() => window.fixture.items.at(-1).dueAt));
  assert.ok((await timestamp.textContent()).trim().length > 8); assert.ok(await timestamp.getAttribute('title'));
  for (const width of [640, 390]) {
    await page.setViewportSize({ width, height: 800 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.screenshot({ path: resolve(artifacts, `messages-${width}.png`) });
  }
  await page.evaluate(() => window.fixture.add());
  const newest = page.locator('[data-reminder-id="reminder-52"]'); await newest.waitFor();
  const visibleBounds = await newest.evaluate(element => { const row=element.getBoundingClientRect(), view=document.querySelector('#inbox-scroll').getBoundingClientRect();return { top:row.top,bottom:row.bottom,viewTop:view.top,viewBottom:view.bottom }; });
  assert.ok(visibleBounds.top >= visibleBounds.viewTop && visibleBounds.bottom <= visibleBounds.viewBottom, 'New reminder is visible when following latest after 100 chat rows.');
  await page.screenshot({ path: resolve(artifacts, 'latest-reminder-390.png') });
  await page.evaluate(() => window.fixture.history());
  await page.waitForTimeout(2200);
  assert.equal(await page.locator('#inbox-scroll').evaluate(element => element.scrollTop), 0, 'Polling preserves deliberate history scroll.');
  await page.evaluate(() => window.fixture.showDismissed()); await page.locator('[data-dismissed]').waitFor();
  await page.evaluate(() => window.fixture.toastClick()); await newest.waitFor();
  await page.waitForFunction(() => window.fixture.latestCalls === 1);
  await page.waitForFunction(() => { const row=document.querySelector('[data-reminder-id="reminder-52"]').getBoundingClientRect(),view=document.querySelector('#inbox-scroll').getBoundingClientRect();return row.top>=view.top&&row.bottom<=view.bottom; });
  assert.equal(await page.locator('[data-dismissed]').count(), 0, 'Reminder click reveals latest Messages from a retained dismissed/history view.');
  const dismissedId=await rows.first().getAttribute('data-reminder-id');
  await rows.first().getByRole('button', { name: 'Dismiss reminder', exact: true }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(id => !document.querySelector('[data-reminder-id="'+id+'"]'), dismissedId);
  assert.equal((await page.evaluate(() => window.fixture.acks)).length, 1);
  if (await page.locator('.scroll-loader').count()) await page.locator('.scroll-loader').last().scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelectorAll('[data-reminder-id]').length === 52);
  await page.waitForTimeout(2200);
  assert.equal(await rows.count(), 52, 'Refresh preserves loaded pages and acknowledged rows stay gone.');
  // A response from a previous server generation must not repopulate the inbox.
  await page.evaluate(() => { window.fixture.hold=true; });
  await page.waitForFunction(() => Boolean(window.fixture.release));
  await page.evaluate(() => { window.fixture.items=[]; window.fixture.epoch(); });
  await page.waitForFunction(() => document.querySelectorAll('[data-reminder-id]').length === 0);
  await page.evaluate(() => window.fixture.release());
  await page.waitForTimeout(100); assert.equal(await rows.count(), 0);
  await page.evaluate(() => { window.fixture.fail=true; window.fixture.epoch(); });
  await page.getByText('Reminders could not load. Try again.').waitFor();
  await page.evaluate(() => { window.fixture.fail=false; });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByText('Reminders could not load. Try again.').waitFor({ state: 'detached' });
  for (const width of [390, 640]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => { window.fixture.add(); window.fixture.epoch(); });
    const reminder = page.locator('[data-reminder-id="reminder-52"]'); await reminder.waitFor(); await reminder.hover();
    const dismiss = reminder.getByRole('button', { name: 'Dismiss reminder', exact: true });
    assert.equal(await dismiss.evaluate(button => { const box=button.getBoundingClientRect();return document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.closest('button')===button; }), true, 'The visible dismiss action must receive pointer input rather than its hidden timestamp.');
    await dismiss.click(); await reminder.waitFor({ state: 'detached' });
  }
  assert.deepEqual(errors, []);
  const report = { passed: true, checks: ['persistent rows','visible due timestamp','newest page behind backlog','latest visibility after 100 chat rows','deliberate history scroll','explicit toast click leaves dismissed/history view','occurrence acknowledgment','older reminder paging','refresh retention','stale server response','failure recovery','keyboard dismissal','pointer dismissal at narrow and normal widths','narrow overflow','neighbor typography'], typography, visibleBounds };
  await writeFile(resolve(artifacts, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally { await browser.close(); }
