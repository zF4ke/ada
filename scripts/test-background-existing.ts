import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { BackgroundWorkspace } from '../apps/server/src/work/background-workspace.ts';

type Window = { window: string; pid: number; processStartedAt: string; title: string };
async function main() {
  const root=await mkdtemp(join(tmpdir(),'Ada existing-window fixture ')), helper=resolve('dist/server/AdaBackground.exe');
  const owner=new BackgroundWorkspace(helper), attached=new BackgroundWorkspace(helper,10000,'existing');
  try {
    const source=join(root,'Fixture.cs'),executable=join(root,'Fixture.exe'),state=join(root,'state.json');
    await writeFile(source,`using System;using System.IO;using System.Windows.Forms;class Fixture:Form{TextBox edit=new TextBox{Left=24,Top=24,Width=360,AccessibleName="Fixture text"};CheckBox check=new CheckBox{Left=24,Top=64,Text="Fixture toggle"};Button apply=new Button{Left=180,Top=64,Text="Fixture apply"};ListBox choices=new ListBox{Left=24,Top=100,Width=160,Height=64,AccessibleName="Fixture choices"};TrackBar range=new TrackBar{Left=200,Top=110,Width=180,Minimum=0,Maximum=10,AccessibleName="Fixture range"};int clicks;Fixture(string[] args){Text=args[0];Width=500;Height=260;Controls.AddRange(new Control[]{edit,check,apply,choices,range});choices.Items.AddRange(new object[]{"First","Second"});apply.Click+=(s,e)=>clicks++;var timer=new Timer{Interval=40};timer.Tick+=(s,e)=>{File.WriteAllText(args[1],edit.Text);File.WriteAllText(args[1]+".controls",check.Checked+"|"+clicks+"|"+choices.SelectedIndex+"|"+range.Value);};timer.Start();}[STAThread]static void Main(string[]args){Application.Run(new Fixture(args));}}`);
    const wpf=process.argv.includes('--wpf'),compiler=join(process.env.SystemRoot??'C:/Windows','Microsoft.NET/Framework64/v4.0.30319/csc.exe');
    if(wpf)await writeFile(source,await readFile(resolve('tests/fixtures/background-wpf.cs')));
    const references=wpf?['/reference:System.Xaml.dll',...['PresentationFramework','PresentationCore','WindowsBase'].map(name=>`/reference:${join(compiler,'..','WPF',`${name}.dll`)}`)]:['/reference:System.Windows.Forms.dll'];
    await promisify(execFile)(compiler,['/nologo','/target:winexe',...references,`/out:${executable}`,source],{windowsHide:true});
    await owner.launch(executable,['Ada selected fixture',state],root,root);
    await owner.launch(executable,['Ada unrelated fixture',join(root,'other.txt')],root,root);
    let windows:Window[]=[];
    for(let n=0;n<100;n++){windows=(await owner.request('windows')).value.windows as Window[];if(windows.length===2)break;await delay(50);}
    const selected=windows.find(window=>window.title==='Ada selected fixture'),other=windows.find(window=>window.title==='Ada unrelated fixture');assert.ok(selected&&other);
    const selection={...selected,executable,observedAt:new Date().toISOString(),desktop:(await owner.request('identity')).value.desktop};
    await assert.rejects(()=>attached.request('attach',{...selection,pid:other.pid}),/selected window changed/);
    const reply=await attached.request('attach',selection);assert.equal(reply.value.ownsApplication,false);
    assert.deepEqual(((await attached.request('windows')).value.windows as Window[]).map(window=>window.window),[selected.window]);
    await assert.rejects(()=>attached.request('capture',{window:other.window}),/not owned/);
    await assert.rejects(()=>attached.launch(executable,[],root,root),/cannot launch/);
    const frame=await attached.request('capture',{window:selected.window});
    if(wpf) {
      const inspection=await attached.request('inspect',{window:selected.window});
      const edit=(inspection.value.controls as {control:string;name:string}[]).find(control=>control.name==='Fixture text'); assert.ok(edit);
      await attached.request('act',{window:selected.window,observation:inspection.value.observation,action:'setValue',control:edit.control,text:'Existing Café 日本語 😀'});
    } else await attached.request('act',{window:selected.window,observation:frame.value.observation,action:'text',x:60,y:65,text:'Existing Café 日本語 😀'});
    await delay(120);assert.equal(await readFile(state,'utf8'),'Existing Café 日本語 😀');
    type Control={control:string;name:string;actions:string[]};
    async function semantic(name:string,action:string,extra:Record<string,unknown>={}) {
      const inspection=await attached.request('inspect',{window:selected!.window});
      const controls=inspection.value.controls as Control[];
      const control=controls.find(control=>control.name===name&&control.actions.includes(action));
      assert.ok(control,`${name} exposes ${action}: ${JSON.stringify(controls)}`);
      const result=await attached.request('act',{window:selected!.window,observation:inspection.value.observation,control:control.control,action,...extra});
      assert.equal(result.value.method,'UI-Automation-pattern');
      return control.control;
    }
    await semantic('Fixture text','setValue',{text:'Exact replacement 日本語 😀'});
    await semantic('Fixture toggle','toggle');
    const consumed=await semantic('Fixture apply','invoke');
    const fresh=await attached.request('capture',{window:selected.window});
    await assert.rejects(()=>attached.request('act',{window:selected.window,observation:fresh.value.observation,control:consumed,action:'invoke'}),/Inspect this window again/);
    await semantic('Second','select');
    await semantic('Fixture range','setRangeValue',{value:7});
    await delay(120);assert.equal(await readFile(state,'utf8'),'Exact replacement 日本語 😀');
    assert.equal(await readFile(state+'.controls','utf8'),'True|1|1|7');
    await attached.close();
    const survived=(await owner.request('windows')).value.windows as Window[];
    assert.ok(survived.some(window=>window.window===selected.window));assert.ok(survived.some(window=>window.window===other.window));
    await mkdir('artifacts/background-workspace',{recursive:true});
    const result={attachedExactSelection:true,foreignWindowRefused:true,launchRefused:true,unicode:true,semanticActions:['setValue','toggle','invoke','select','setRangeValue'],consumedControlRefused:true,selectedApplicationSurvivesDetach:true,unrelatedApplicationSurvives:true,ownerInputUsed:false};
    await writeFile(`artifacts/background-workspace/existing-window${wpf?'-wpf':''}.json`,JSON.stringify({toolkit:wpf?'WPF':'WinForms',...result},null,2));console.log(JSON.stringify(result));
  } finally {await attached.close();await owner.close();assert.ok(resolve(root).startsWith(join(resolve(tmpdir()),'Ada existing-window fixture ')));await rm(root,{recursive:true,force:true,maxRetries:20,retryDelay:100});}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
