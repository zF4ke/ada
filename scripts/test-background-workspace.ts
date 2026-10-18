import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { BackgroundWorkspace } from '../apps/server/src/work/background-workspace.ts';

async function main() {
const execute = promisify(execFile), root = await mkdtemp(join(tmpdir(), 'Ada background matrix '));
const worker = new BackgroundWorkspace(resolve('dist/server/AdaBackground.exe'));
type Window = { window: string; pid: number; title: string; bounds: { Left: number; Top: number; Right: number; Bottom: number } };
const measurements: unknown[] = [];
try {
  const fixture = join(root, 'Fixture.exe'), state = join(root, 'state.json'), source = join(root, 'Fixture.cs');
  await writeFile(source, `using System;using System.IO;using System.Drawing;using System.Windows.Forms;using System.Web.Script.Serialization;
class Fixture:Form{
TextBox edit=new TextBox{Left=20,Top=20,Width=440,Height=36,Multiline=true};Button button=new Button{Left=20,Top=80,Width=120,Text="Click fixture"};int clicks=0,rights=0,drags=0;string state;
Fixture(string file){state=file;Text="Ada private Win32 fixture";Width=640;Height=420;Controls.Add(edit);Controls.Add(button);button.Click+=(s,e)=>{clicks++;};button.MouseUp+=(s,e)=>{if(e.Button==MouseButtons.Right)rights++;};button.MouseMove+=(s,e)=>{if(e.Button==MouseButtons.Left)drags++;};var timer=new Timer{Interval=40};timer.Tick+=(s,e)=>{string control=Path.Combine(Path.GetDirectoryName(state),"control.txt");if(File.Exists(control)){string command=File.ReadAllText(control);File.Delete(control);if(command=="move")Left+=20;if(command=="replace")RecreateHandle();if(command=="hang")System.Threading.Thread.Sleep(30000);}File.WriteAllText(state,new JavaScriptSerializer().Serialize(new{text=edit.Text,clicks,rights,drags,pid=System.Diagnostics.Process.GetCurrentProcess().Id}));};timer.Start();}
[STAThread]static void Main(string[]args){Application.EnableVisualStyles();Application.Run(new Fixture(args[0]));}}
`);
  const compiler = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
  await execute(compiler, ['/nologo', '/target:winexe', '/reference:System.Web.Extensions.dll', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll', `/out:${fixture}`, source], { windowsHide: true });
  const identity = await worker.request('identity'); assert.match(identity.workspace, /^AdaWorkspace_/); assert.equal(identity.value.systemInput, false);
  await worker.launch(fixture, [state], root, root);
  async function windows() { return (await worker.request('windows')).value.windows as Window[]; }
  let target: Window | undefined;
  for (let n = 0; n < 100 && !target; n++) { target = (await windows()).find(item => item.title === 'Ada private Win32 fixture'); if (!target) await delay(50); }
  assert.ok(target, 'Launched windows must remain on the private desktop and in its process job.');
  async function observe(window = target!.window) {
    const start = performance.now(), capture = await worker.request('capture', { window });
    const png = Buffer.from(capture.value.png as string, 'base64'); assert.ok(png.length > 1000);
    await mkdir('artifacts/background-workspace', { recursive: true }); await writeFile('artifacts/background-workspace/win32.png', png);
    measurements.push({ operation: 'capture', ms: performance.now() - start, bytes: png.length });
    return capture.value.observation as string;
  }
  async function act(action: string, args: Record<string, unknown>) {
    const observation = await observe(), start = performance.now();
    const result = await worker.request('act', { window: target!.window, observation, action, ...args });
    measurements.push({ operation: action, ms: performance.now() - start, accepted: result.value.accepted });
    return observation;
  }
  async function readState() { await delay(100); return JSON.parse(await readFile(state, 'utf8')) as { text: string; clicks: number; rights: number; drags: number }; }
  await act('text', { x: 40, y: 65, text: 'Café 日本語 😀' });
  assert.equal((await readState()).text, 'Café 日本語 😀');
  const old = await act('click', { x: 55, y: 125 });
  assert.equal((await readState()).clicks, 1);
  await assert.rejects(() => worker.request('act', { window: target!.window, observation: old, action: 'click', x: 55, y: 125 }), /Observe.*again/);
  const observation = await observe();
  await assert.rejects(() => worker.request('act', { window: target!.window, observation, action: 'key', key: 'Ctrl+A', x: 40, y: 65 }), /Unsupported key/);
  await assert.rejects(() => worker.request('capture', { window: '1' }), /not owned/);
  await act('rightClick', { x: 55, y: 125 }); await act('drag', { x: 55, y: 125, toX: 80, toY: 125 });
  const final = await readState(); measurements.push({ fixtureState: final });
  const beforeMove = await observe(); await writeFile(join(root, 'control.txt'), 'move'); await delay(100);
  await assert.rejects(() => worker.request('act', { window: target!.window, observation: beforeMove, action: 'click', x: 55, y: 125 }), /target changed/);
  const beforeReplace = await observe(), oldWindow = target!.window; await writeFile(join(root, 'control.txt'), 'replace'); await delay(100);
  await assert.rejects(() => worker.request('act', { window: oldWindow, observation: beforeReplace, action: 'click', x: 55, y: 125 }), /not owned/);
  await worker.close();
  await assert.rejects(() => worker.request('windows'), /closed/);
  const hung = new BackgroundWorkspace(resolve('dist/server/AdaBackground.exe'), 500);
  try {
    await hung.launch(fixture, [state], root, root); let window: Window | undefined;
    for (let count=0;count<100&&!window;count++) { window = ((await hung.request('windows')).value.windows as Window[]).find(item => item.title === 'Ada private Win32 fixture'); if (!window) await delay(50); }
    assert.ok(window); await writeFile(join(root, 'control.txt'), 'hang'); await delay(100);
    await assert.rejects(() => hung.request('capture', { window: window.window }), /stopped|ended/);
  } finally { await hung.close(); }
  await writeFile('artifacts/background-workspace/result.json', JSON.stringify({ scope: 'classic WinForms fixture on private Windows desktop', identity, measurements, final, qualified: ['Unicode text', 'click', 'frame consumption', 'foreign-window refusal', 'modifier refusal', 'bounds-change refusal', 'replaced-HWND refusal', 'hung capture cancellation', 'Stop and job cleanup'], unqualified: ['native Discord', 'real hover', 'file pickers', 'modifier combinations', 'general drag'], ownerInputCaptured: false }, null, 2));
  console.log(JSON.stringify({ privateDesktop: identity.workspace, final, measurements }, null, 2));
} finally { await worker.close(); assert.equal(resolve(root).startsWith(join(resolve(tmpdir()), 'Ada background matrix ')), true); await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
