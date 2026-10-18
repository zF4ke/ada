import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BackgroundWorkspace } from '../apps/server/src/work/background-workspace.ts';

type Window = { window: string; pid: number; title: string; bounds: { Left: number; Top: number; Right: number; Bottom: number } };
type Control = { name: string; type: string; x: number; y: number; width: number; height: number };
async function main() {
  const root = await mkdtemp(join(tmpdir(), 'Ada background dialogs '));
  const worker = new BackgroundWorkspace(resolve('release/Ada/resources/server/AdaBackground.exe'));
  const report: Record<string, unknown> = { build: JSON.parse(await readFile('release/Ada/resources/server/runtime.json','utf8')).build,
    binarySha256: createHash('sha256').update(await readFile('release/Ada/resources/server/AdaBackground.exe')).digest('hex'),
    ownerApplicationsUsed: false, ownerInputCaptured: false, operations: [] };
  const operations = report.operations as unknown[];
  try {
    const source = join(root, 'Fixture.cs'), executable = join(root, 'Fixture.exe'), state = join(root, 'state.json');
    await writeFile(join(root, 'fixture.txt'), 'Disposable file-picker fixture.');
    await writeFile(source, `using System;using System.IO;using System.Drawing;using System.Windows.Forms;using System.Web.Script.Serialization;
class Fixture:Form{int menus=0;string selected="";Fixture(string file){Text="Ada dialog fixture";Width=640;Height=420;var menu=new MenuStrip();var entry=new ToolStripMenuItem("Fixture menu");entry.DropDownItems.Add("Count fixture",null,(s,e)=>menus++);menu.Items.Add(entry);Controls.Add(menu);MainMenuStrip=menu;var button=new Button{Left=24,Top=80,Width=200,Height=40,Text="Open fixture file"};button.Click+=(s,e)=>{using(var dialog=new OpenFileDialog{Title="Ada fixture picker",InitialDirectory=Path.GetDirectoryName(file),Filter="Text files|*.txt"}){if(dialog.ShowDialog(this)==DialogResult.OK)selected=Path.GetFileName(dialog.FileName);}};Controls.Add(button);var timer=new Timer{Interval=50};timer.Tick+=(s,e)=>File.WriteAllText(file,new JavaScriptSerializer().Serialize(new{menus,selected}));timer.Start();}[STAThread]static void Main(string[]args){Application.Run(new Fixture(args[0]));}}`);
    const compiler = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
    await promisify(execFile)(compiler, ['/nologo', '/target:winexe', '/reference:System.Web.Extensions.dll', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', `/out:${executable}`, source], { windowsHide: true });
    await worker.request('identity'); await worker.launch(executable, [state], root, root);
    async function windows() { return (await worker.request('windows')).value.windows as Window[]; }
    async function find(title: string) { for (let n=0;n<30;n++) { const found=(await windows()).find(item=>item.title===title); if(found)return found;await delay(100); } throw Error('Fixture window unavailable: '+title); }
    async function inspect(target: Window) { return (await worker.request('inspect',{window:target.window})).value.controls as Control[]; }
    async function act(target: Window, control: Control, action: string, extra: Record<string, unknown> = {}) {
      const capture = await worker.request('capture',{window:target.window}), began=performance.now();
      const bounds=(capture.value.target as Window).bounds;
      try {
        const result=await worker.request('act',{window:target.window,observation:capture.value.observation,action,x:Math.round(control.x+control.width/2-bounds.Left),y:Math.round(control.y+control.height/2-bounds.Top),...extra});
        operations.push({action,control:control.name,ms:performance.now()-began,accepted:result.value.accepted});
      } catch(error) { operations.push({action,control:control.name,ms:performance.now()-began,accepted:false,effectsUnknown:true,error:String(error)}); }
      await delay(150);
    }
    async function readState() { for(let n=0;n<10;n++){try{return JSON.parse(await readFile(state,'utf8')) as {menus:number;selected:string};}catch{await delay(50);}}throw Error('Fixture state unavailable.'); }
    const target=await find('Ada dialog fixture');
    try {
      const entry=(await inspect(target)).find(control=>control.name==='Fixture menu'); assert.ok(entry);
      await act(target,entry,'click');
      const candidates=await windows();report.menuWindows=candidates;
      let count: {target:Window;control:Control}|undefined;
      for(const window of candidates){const control=(await inspect(window)).find(item=>item.name==='Count fixture');if(control){count={target:window,control};break;}}
      if(!count)throw Error('Opened menu has no scoped actionable item.');
      await act(count.target,count.control,'click');report.menu=(await readState()).menus===1;
    } catch(error) { report.menu=false;report.menuError=String(error); }
    // Dismiss a menu if it remained open before opening the separate fixture picker.
    const fresh=await worker.request('capture',{window:target.window});
    await worker.request('act',{window:target.window,observation:fresh.value.observation,action:'key',key:'Escape',x:30,y:60});
    try {
      const button=(await inspect(target)).find(control=>control.name==='Open fixture file');assert.ok(button);await act(target,button,'click');
      const picker=await find('Ada fixture picker'), controls=await inspect(picker);report.pickerControls=controls;
      const field=controls.filter(control=>control.type==='ControlType.Edit'&&control.width>100).sort((a,b)=>b.y-a.y)[0];assert.ok(field,'File-name edit field available in owned dialog.');
      await act(picker,field,'text',{text:'fixture.txt'});
      const open=controls.find(control=>control.type==='ControlType.Button'&&/^(Open|Abrir|&Open|&Abrir)$/.test(control.name));assert.ok(open,'Owned Open button available.');
      await act(picker,open,'click');report.filePicker=(await readState()).selected==='fixture.txt';
    } catch(error) {report.filePicker=false;report.filePickerError=String(error);}
    report.final=await readState();
    const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',`Get-Process -Id ${target.pid} | Select-Object WorkingSet64,PrivateMemorySize64,HandleCount | ConvertTo-Json -Compress`],{windowsHide:true,timeout:10000});
    report.fixtureResources=JSON.parse(stdout);report.resourceScope='Fixture root process only, not browser descendants or representative load.';
  } finally {
    await worker.close();report.cleanupConfirmed=true;
    await mkdir('artifacts/background-workspace',{recursive:true});await writeFile('artifacts/background-workspace/dialogs.json',JSON.stringify(report,null,2));
    console.log(JSON.stringify({menu:report.menu,filePicker:report.filePicker,menuError:report.menuError,filePickerError:report.filePickerError,cleanupConfirmed:report.cleanupConfirmed}));
    if (report.menu !== true || report.filePicker !== true) process.exitCode=1;
    assert.ok(resolve(root).startsWith(join(resolve(tmpdir()),'Ada background dialogs ')));await rm(root,{recursive:true,force:true,maxRetries:20,retryDelay:100});
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
