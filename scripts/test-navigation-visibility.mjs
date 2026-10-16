import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada navigation visibility ')), fixture = productPreviewFixture();
fixture.snapshot.messages = []; fixture.snapshot.handling = []; fixture.snapshot.tasks = [];
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');

const server = createServer((req,res)=>{
 if(req.headers.authorization !== 'Bearer '+token){res.writeHead(401).end();return;}
 const url=new URL(req.url,'http://localhost');
 if(url.pathname==='/v1/health'){res.setHeader('Content-Type','application/json');res.end(JSON.stringify({version:1,instanceId}));}
 else fixture.handle(req,res,url);
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
await mkdir(join(directory,'desktop'),{recursive:true});
await writeFile(join(directory,'desktop/input.json'),JSON.stringify({version:1,draft:'',outbox:[],autoHide:false}));
await writeFile(join(directory,'connection.json'),JSON.stringify({version:1,instanceId,token,port:server.address().port,pid:process.pid}));
const env={...process.env,ADA_DATA_DIR:directory,ADA_NODE_PATH:process.execPath};delete env.ELECTRON_RUN_AS_NODE;
const packaged=process.env.ADA_PACKAGE_DIR;
const desktop=await electron.launch({executablePath:resolve(packaged?join(packaged,'Ada.exe'):'node_modules/electron/dist/electron.exe'),args:packaged?[]:[resolve('dist/desktop/main.cjs')],env});
try{
 await desktop.firstWindow();
 for(let i=0;i<100&&!desktop.windows().some(p=>p.url()==='ada://app/index.html');i++)await new Promise(done=>setTimeout(done,50));
 const page=desktop.windows().find(p=>p.url()==='ada://app/index.html');
 await page.locator('.model-trigger').waitFor();
 await page.locator('#input').fill('Keep this draft while switching apps.');
 for(const action of ['hide-show','minimize-restore','pin-unpin','focus']){
  for(let i=0;i<12;i++){
   const state=await desktop.evaluate(async({BrowserWindow},action)=>{
    const owner=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL()==='ada://app/index.html');
    const rail=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('?navigation'));
    if(action==='hide-show'){owner.hide();owner.show();owner.moveTop();owner.focus();}
    if(action==='minimize-restore'){owner.minimize();await new Promise(r=>setTimeout(r,50));owner.restore();owner.show();owner.moveTop();owner.focus();}
    if(action==='pin-unpin')owner.setAlwaysOnTop(!owner.isAlwaysOnTop());
    if(action==='focus'){rail.focus();owner.focus();}
    await new Promise(r=>setTimeout(r,120));
    return {ownerVisible:owner.isVisible(),minimized:owner.isMinimized(),railVisible:rail.isVisible(),owner:owner.getBounds(),rail:rail.getBounds()};
   },action);
   assert.equal(state.ownerVisible,true,JSON.stringify({action,i,state}));
   assert.equal(state.minimized,false,JSON.stringify({action,i,state}));
   assert.equal(state.railVisible,true,JSON.stringify({action,i,state}));
  }
  console.log(action+' kept the sidebar visible in 12 cycles.');
 }
 for (let cycle=0;cycle<12;cycle++) {
  const target=await desktop.evaluate(async({BrowserWindow,screen},cycle)=>{
   const owner=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL()==='ada://app/index.html');
   const rail=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().endsWith('?navigation'));
   let blocker=BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Other app fixture');
   if(!blocker){blocker=new BrowserWindow({show:false,title:'Other app fixture',width:1000,height:900});await blocker.loadURL('data:text/html,<title>Other app fixture</title>Other app');}
   const area=screen.getDisplayMatching(owner.getBounds()).workArea;blocker.setBounds(area);
   owner.setSize(cycle%2===0?460:760,400);
   owner.setAlwaysOnTop(cycle%2===1);
   blocker.show();blocker.focus();await new Promise(done=>setTimeout(done,50));
   // Replay the reported lost-child state while another window owns focus.
   if(cycle%3===1)rail.hide();
   owner.focus();await new Promise(done=>setTimeout(done,150));
   const b=rail.getBounds(),main=owner.getBounds();return {width:main.width,gap:main.x-b.x-b.width,point:screen.dipToScreenPoint({x:b.x+b.width/2,y:b.y+24}),expected:rail.getNativeWindowHandle().readBigUInt64LE().toString(),railVisible:rail.isVisible(),ownerFocused:owner.isFocused()};
  },cycle);
  const ps=`Add-Type @'
using System;using System.Runtime.InteropServices;public class RailProbe{[StructLayout(LayoutKind.Sequential)]public struct Point{public int X,Y;}[DllImport("user32.dll")]public static extern bool SetProcessDPIAware();[DllImport("user32.dll")]public static extern IntPtr WindowFromPoint(Point p);[DllImport("user32.dll")]public static extern IntPtr GetAncestor(IntPtr h,uint f);}
'@
[RailProbe]::SetProcessDPIAware()|Out-Null;$p=[RailProbe+Point]::new();$p.X=${target.point.x};$p.Y=${target.point.y};[RailProbe]::GetAncestor([RailProbe]::WindowFromPoint($p),2).ToInt64()`;
  const actual=execFileSync('powershell.exe',['-NoProfile','-Command',ps],{encoding:'utf8',windowsHide:true}).trim();
  console.log(JSON.stringify({cycle,...target,actual}));
  assert.equal(target.ownerFocused,true);
  assert.equal(target.gap,12,'Sidebar recovery keeps the normal native window gap.');
  assert.equal(actual,target.expected,'The sidebar must be above the other app after switching back to Ada.');
  assert.equal(await page.locator('#input').evaluate(input=>document.activeElement===input),true,'Sidebar recovery must preserve composer focus.');
  assert.equal(await page.locator('#input').inputValue(),'Keep this draft while switching apps.');
 }
 await mkdir('artifacts/navigation',{recursive:true});
 await page.screenshot({path:'artifacts/navigation/focus-restored.png'});
 const railPage=desktop.windows().find(p=>p.url().endsWith('?navigation'));
 await railPage.getByRole('button',{name:'Tasks',exact:true}).click();
 assert.equal(await railPage.getByRole('button',{name:'Tasks',exact:true}).getAttribute('aria-current'),'page');
 await railPage.screenshot({path:'artifacts/navigation/rail-restored.png'});
}finally{
 await desktop.close();for(const client of fixture.clients)client.end();await new Promise(done=>server.close(done));
 assert.ok(directory.startsWith(join(tmpdir(),'Ada navigation visibility ')));await rm(directory,{recursive:true,force:true,maxRetries:20,retryDelay:150});
}
