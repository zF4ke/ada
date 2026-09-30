import { _electron as electron } from 'playwright';
import { build } from 'esbuild';
import { mkdtemp, writeFile, readFile, rm, mkdir, cp, copyFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import assert from 'node:assert/strict';

// Budgets must exist before the first comparison. Preserve earlier reports.
const budgets = JSON.parse(await readFile('docs/testing/windows-geometry-budgets.json', 'utf8'));
assert.ok(Date.parse(budgets.frozenAt) < Date.now());
const directory = await mkdtemp(join(tmpdir(), 'Ada geometry '));
let desktop;
const results = [];
const command = promisify(execFile);
const percentile = (values, p) => [...values].sort((a,b)=>a-b)[Math.min(values.length-1, Math.ceil(values.length*p)-1)] ?? 0;
try {
  const packaged = resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada');
  for (const entry of await readdir(packaged,{withFileTypes:true})) {
    if(entry.name==='resources') continue;
    if(entry.isDirectory()) await cp(join(packaged,entry.name),join(directory,entry.name),{recursive:true});
    else await copyFile(join(packaged,entry.name),join(directory,entry.name));
  }
  const appDirectory=join(directory,'resources/app');await mkdir(appDirectory,{recursive:true});
  await build({entryPoints:['apps/desktop/src/presentation.ts'],outfile:join(appDirectory,'presentation.cjs'),bundle:true,platform:'node',format:'cjs',external:['electron']});
  await writeFile(join(appDirectory, 'package.json'), JSON.stringify({main:'main.cjs'}));
  await writeFile(join(appDirectory, 'main.cjs'), `const {app,BrowserWindow,screen}=require('electron');
  const {attachPresentation}=require('./presentation.cjs');
  app.whenReady().then(async()=>{
   const area=screen.getPrimaryDisplay().workArea;
   global.sentinel=new BrowserWindow({width:760,height:760,x:area.x+180,y:area.y+30,frame:false,webPreferences:{backgroundThrottling:false}});
   await sentinel.loadURL('data:text/html,'+encodeURIComponent('<body style="background:#eee;font:24px Segoe UI"><button style="position:absolute;top:390px;left:100px;width:260px;height:70px" onclick="window.clicks++">Disposable sentinel</button><script>window.clicks=0;window.wheels=0;addEventListener("wheel",()=>window.wheels++)</script>'));
   global.view=new BrowserWindow({width:680,height:76,x:area.x+200,y:area.y+50,frame:false,backgroundColor:'#090b0c',webPreferences:{backgroundThrottling:false}});
   await view.loadURL('data:text/html,'+encodeURIComponent('<body style="margin:0;background:#090b0c;color:white"><textarea id="draft" style="box-sizing:border-box;width:100%;height:60px;background:#111;color:white;font:16px Segoe UI">Keep input Café 日本語</textarea><section style="height:560px">Shared geometry fixture</section><script>window.frames=[];let prior=performance.now();function tick(now){window.frames.push(now-prior);prior=now;requestAnimationFrame(tick)}requestAnimationFrame(tick)</script>'));
   global.presentation=attachPresentation(view); global.calls=[]; global.mode='native';
   const bounds=view.setBounds.bind(view);view.setBounds=(next)=>{const start=performance.now();bounds(next);calls.push({at:start,duration:performance.now()-start,height:next.height});};
   global.shapeTarget=76;global.shapeHeight=76;global.velocity=0;global.timer=null;
   global.fit=(target,reduced=false)=>{
    if(mode==='native'){presentation.fit(target,reduced,String(global.revision=(global.revision||0)+1));return;}
    shapeTarget=target;if(reduced){shapeHeight=target;velocity=0;view.setShape([{x:0,y:0,width:680,height:target}]);return;}
    if(timer)return;let previous=performance.now();const frequency=screen.getDisplayMatching(view.getBounds()).displayFrequency||60;
    const step=()=>{const start=performance.now(),dt=Math.min((start-previous)/1000,.032);previous=start;
     velocity+=((shapeTarget-shapeHeight)*420-velocity*38)*dt;shapeHeight+=velocity*dt;
     if(Math.abs(shapeTarget-shapeHeight)<.5&&Math.abs(velocity)<2){shapeHeight=shapeTarget;velocity=0;}
     view.setShape([{x:0,y:0,width:680,height:Math.round(shapeHeight)}]);calls.push({at:start,duration:performance.now()-start,height:Math.round(shapeHeight)});
     view.webContents.executeJavaScript('document.body.style.height='+JSON.stringify(Math.round(shapeHeight)+'px')).catch(()=>{});
     if(shapeHeight===shapeTarget){timer=null;return;}timer=setTimeout(step,1000/frequency);
    };timer=setTimeout(step,0);
   };
   view.show();view.focus();
  });app.on('window-all-closed',()=>app.quit());`);
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  desktop=await electron.launch({executablePath:join(directory,'Ada.exe'),env});
  await desktop.firstWindow();
  let page;for(let i=0;i<100;i++){page=desktop.windows().find(p=>p.url().includes('Keep%20input'));if(page)break;await new Promise(r=>setTimeout(r,30));}
  assert.ok(page);await page.locator('#draft').waitFor();
  const environment=await desktop.evaluate(({app,screen})=>({electron:process.versions.electron,node:process.version,platform:process.platform,
    displays:screen.getAllDisplays().map(d=>({id:d.id,bounds:d.bounds,workArea:d.workArea,scaleFactor:d.scaleFactor,displayFrequency:d.displayFrequency})),gpu:app.getGPUFeatureStatus(),metrics:app.getAppMetrics()}));
  await mkdir('artifacts/geometry',{recursive:true});
  for(const mode of ['native','region']){
    await desktop.evaluate((_,mode)=>{global.mode=mode;presentation.suspend(mode==='region');view.setShape([]);view.setSize(680,mode==='region'?620:76);shapeHeight=76;velocity=0;if(mode==='region')view.setShape([{x:0,y:0,width:680,height:76}]);fit(620);},mode);
    await new Promise(r=>setTimeout(r,1000));await desktop.evaluate(()=>fit(76));await new Promise(r=>setTimeout(r,1000));
  }
  for(const run of [0,1,2]) for(const mode of run%2?['region','native']:['native','region']) {
   await desktop.evaluate((_,mode)=>{global.mode=mode;presentation.suspend(mode==='region');view.setShape([]);view.setSize(680,mode==='region'?620:76);shapeHeight=76;velocity=0;calls=[];if(mode==='region')view.setShape([{x:0,y:0,width:680,height:76}]);view.show();view.focus();},mode);
   await page.locator('#draft').focus();await page.locator('#draft').fill('Keep input Café 日本語');
   await page.evaluate(()=>{window.frames=[];const f=document.querySelector('#draft');f.setSelectionRange(5,10);});
   const samples=[];
   for(let cycle=0;cycle<10;cycle++) {
    const started=Date.now();await desktop.evaluate(()=>fit(620));await new Promise(r=>setTimeout(r,90));
    await desktop.evaluate(()=>fit(260));await page.keyboard.type('X');await desktop.evaluate(()=>fit(620));
    await new Promise(r=>setTimeout(r,900));
    const settled=await desktop.evaluate(()=>mode==='native'?view.getBounds().height:shapeHeight);
    assert.ok(Math.abs(settled-620)<=1,'Growth settles at the same height');
    samples.push({cycle,settledMs:Date.now()-started});
    await desktop.evaluate(()=>fit(76));await new Promise(r=>setTimeout(r,900));
    assert.ok(await page.locator('#draft').evaluate(f=>document.activeElement===f),'Input retains focus through geometry');
   }
   assert.equal(await page.locator('#draft').inputValue(),'Keep XXXXXXXXXX Café 日本語','Typing replaces the selection once, then appends all ten keys');
   const stats=await desktop.evaluate(({app})=>({calls,metrics:app.getAppMetrics(),height:mode==='native'?view.getBounds().height:shapeHeight}));
   const frames=await page.evaluate(()=>window.frames);
   const intervals=stats.calls.slice(1).map((sample,index)=>sample.at-stats.calls[index].at).filter(n=>n<500);
   results.push({run,mode,samples,stats,rendererFrames:frames,stepP95Ms:percentile(intervals,.95),rendererFrameP95Ms:percentile(frames,.95),worstRendererFrameMs:Math.max(...frames)});
   assert.ok(samples.every(s=>s.settledMs<=budgets.budgets.settlementMs));
   // WindowFromPoint establishes actual native clipping against a disposable target.
   const target=await desktop.evaluate(({screen})=>{sentinel.setAlwaysOnTop(true);sentinel.moveTop();view.setAlwaysOnTop(true);view.moveTop();const b=view.getBounds();const point=screen.dipToScreenPoint({x:b.x+180,y:b.y+420});return {point,pid:process.pid};});
   const ps=`Add-Type @'
using System;using System.Runtime.InteropServices;public class Probe{[StructLayout(LayoutKind.Sequential)]public struct Point{public int X,Y;}[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();[DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(Point p);[DllImport("user32.dll")]public static extern uint GetWindowThreadProcessId(IntPtr h,out uint p);[DllImport("user32.dll")]public static extern bool SetCursorPos(int x,int y);[DllImport("user32.dll")]public static extern bool GetCursorPos(out Point p);[DllImport("user32.dll")]public static extern void mouse_event(uint f,uint x,uint y,uint d,UIntPtr e);}
'@
[Probe]::SetProcessDPIAware()|Out-Null;$p=[Probe+Point]::new();$p.X=${target.point.x};$p.Y=${target.point.y};$id=0;[Probe]::GetWindowThreadProcessId([Probe]::WindowFromPoint($p),[ref]$id)|Out-Null;if($id -ne ${target.pid}){throw 'Point is outside the disposable process'};$old=[Probe+Point]::new();[Probe]::GetCursorPos([ref]$old)|Out-Null;try{[Probe]::SetCursorPos($p.X,$p.Y)|Out-Null;[Probe]::mouse_event(2,0,0,0,[UIntPtr]::Zero);[Probe]::mouse_event(4,0,0,0,[UIntPtr]::Zero);[Probe]::mouse_event(2048,0,0,120,[UIntPtr]::Zero)}finally{[Probe]::SetCursorPos($old.X,$old.Y)|Out-Null}`;
   await command('powershell.exe',['-NoProfile','-Command',ps]);
   const sentinel=desktop.windows().find(p=>p.url().includes('Disposable%20sentinel'));
   assert.ok(await sentinel.evaluate(()=>window.clicks>0&&window.wheels>0),'Clicks and scroll outside visible bounds reach the sentinel');
   await desktop.evaluate(()=>{view.focus();fit(76,true);});
  }
  const transitions=[];
  for(const display of environment.displays){
   await desktop.evaluate((_,d)=>{view.setShape([]);mode='native';presentation.suspend(false);view.setPosition(d.workArea.x+100,d.workArea.y+80);view.focus();fit(260,true);},display);
   await page.keyboard.type('Z');
   transitions.push(await desktop.evaluate(({screen})=>({bounds:view.getBounds(),display:screen.getDisplayMatching(view.getBounds()).id,scale:screen.getDisplayMatching(view.getBounds()).scaleFactor})));
   assert.equal(transitions.at(-1).display,display.id,'Moves target each real monitor');
  }
  const report={budgets,environment,packaged,results,transitions,scope:'Copied release Electron runtime with disposable fixture main, production native coordinator, equivalent region spring, OS pointer clipping and physical display placement. Not a compositor frame measurement, actual IME composition, display hot-unplug or hardware sleep.'};
  await writeFile('artifacts/geometry/comparison-packaged-20260930.json',JSON.stringify(report,null,2));
  console.log(JSON.stringify({environment,summary:results.map(({run,mode,stepP95Ms,rendererFrameP95Ms,worstRendererFrameMs})=>({run,mode,stepP95Ms,rendererFrameP95Ms,worstRendererFrameMs})),transitions}));
  for(const result of results){
    assert.ok(result.stepP95Ms<=budgets.budgets.stepP95Ms,`${result.mode} step p95 exceeds the frozen budget`);
    assert.ok(result.rendererFrameP95Ms<=budgets.budgets.rendererFrameP95Ms,`${result.mode} renderer p95 exceeds the frozen budget`);
    assert.ok(result.worstRendererFrameMs<=budgets.budgets.worstSchedulingStallMs,`${result.mode} renderer scheduling stall exceeds the frozen budget`);
  }
  for(const mode of ['native','region']){
    const sets=results.filter(r=>r.mode===mode).map(r=>r.stats.metrics.reduce((sum,m)=>sum+m.memory.workingSetSize,0)/1024);
    assert.ok(Math.max(...sets)-sets[0]<=budgets.budgets.workingSetGrowthMiB,`${mode} working set grows beyond the frozen steady-state budget`);
  }
}finally{
 if(desktop)await desktop.close();assert.equal(dirname(resolve(directory)),resolve(tmpdir()));assert.ok(basename(directory).startsWith('Ada geometry '));await rm(directory,{recursive:true,force:true,maxRetries:10,retryDelay:100});
}
