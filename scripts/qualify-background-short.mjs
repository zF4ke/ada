import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

if (!process.argv.includes('--idle')) throw new Error('Use --idle for the short idle-owner coexistence check.');
const run = promisify(execFile), folder = resolve('artifacts/background-workspace');
await mkdir(folder, { recursive: true });
const bundle = join(folder, 'workspace.cjs');
await build({ entryPoints: ['apps/server/src/work/background-workspace.ts'], outfile: bundle, bundle: true, platform: 'node', format: 'cjs' });
const { BackgroundWorkspace } = createRequire(import.meta.url)(bundle);
const root = await mkdtemp(join(tmpdir(), 'Ada short coexistence ')), compiler = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const source = join(root, 'Fixture.cs'), executable = join(root, 'Fixture.exe'), state = join(root, 'state.txt'), marker = join(root, 'observer.stop');
await run(compiler, ['/nologo', '/target:exe', `/out:${join(folder, 'DesktopCoexistence.exe')}`, resolve('tests/fixtures/desktop-coexistence.cs')], { windowsHide: true });
await writeFile(source, 'using System;using System.IO;using System.Windows.Forms;class Fixture:Form{TextBox edit=new TextBox{Width=300,AccessibleName="Coexistence text"};Fixture(string path){Text="Ada short coexistence fixture";Controls.Add(edit);var timer=new Timer{Interval=30};timer.Tick+=(s,e)=>File.WriteAllText(path,edit.Text);timer.Start();}[STAThread]static void Main(string[]args){Application.Run(new Fixture(args[0]));}}');
await run(compiler, ['/nologo', '/target:winexe', '/reference:System.Windows.Forms.dll', `/out:${executable}`, source], { windowsHide: true });
const observer = spawn(join(folder, 'DesktopCoexistence.exe'), [marker, String(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let observed = '', ready;
const started = new Promise(resolve => { ready = resolve; });
observer.stdout.on('data', chunk => { observed += chunk; if (observed.includes('ready')) ready(); });
const ended = new Promise((resolve, reject) => { observer.once('error', reject); observer.once('close', code => code === 0 ? resolve() : reject(new Error(`Observer exited ${code}.`))); });
const worker = new BackgroundWorkspace(resolve('dist/server/AdaBackground.exe'));
const began = performance.now();
try {
  await started;
  await worker.launch(executable, [state], root, root);
  let target;
  for (let i = 0; i < 50 && !target; i++) { target = (await worker.request('windows')).value.windows[0]; if (!target) await delay(30); }
  assert.ok(target);
  const inspected = await worker.request('inspect', { window: target.window });
  const control = inspected.value.controls.find(control => control.name === 'Coexistence text'); assert.ok(control);
  await worker.request('act', { window: target.window, observation: inspected.value.observation, action: 'setValue', control: control.control, text: 'Background Café 日本語 😀' });
  await delay(60); assert.equal(await readFile(state, 'utf8'), 'Background Café 日本語 😀');
  await worker.close();
} finally {
  await worker.close(); await writeFile(marker, 'stop'); await ended;
  assert.ok(resolve(root).startsWith(join(resolve(tmpdir()), 'Ada short coexistence ')));
  await rm(root, { recursive: true, force: true });
}
const measurement = JSON.parse(observed.trim().split('\n').at(-1));
const report = { exactState: true, privateDesktop: true, measurement, elapsedMs: Math.round(performance.now() - began), ownerTextCollected: false };
await writeFile(join(folder, 'short-coexistence.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
assert.ok(measurement.foregroundChanges === 0 && measurement.pointerChanges === 0, 'The short idle-owner measurement recorded shared desktop changes.');
