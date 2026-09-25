import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises';
import { join, dirname, resolve, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { ScreenTools } from '../apps/server/src/work/screen.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';
import { Persistence } from '../apps/server/src/persistence.ts';
import { KnowledgeAssets } from '../apps/server/src/knowledge/assets.ts';

test('Windows screen capture, coordinate click, Unicode typing, and consumed-observation rejection use a disposable target', { timeout: 30000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada screen ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const file = join(directory, 'typed.txt');
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type 'using System; using System.Runtime.InteropServices; public class FixtureDpi { [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr p); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr w, IntPtr p); [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId(); [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint a,uint b,bool attach); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr w,int command); }'
[FixtureDpi]::SetProcessDpiAwarenessContext([IntPtr]::new(-4)) | Out-Null
$form = [Windows.Forms.Form]::new()
$form.Text = 'Ada disposable screen fixture'
$form.ClientSize = [Drawing.Size]::new(360,180)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$box = [Windows.Forms.TextBox]::new()
$box.Location = [Drawing.Point]::new(24,48)
$box.Size = [Drawing.Size]::new(300,30)
$form.Controls.Add($box)
$box.Add_TextChanged({ [IO.File]::WriteAllText($env:ADA_FIXTURE_OUTPUT, $box.Text, [Text.UTF8Encoding]::new($false)) })
$form.Add_Shown({ [FixtureDpi]::ShowWindow($form.Handle,5) | Out-Null; $foreground=[FixtureDpi]::GetWindowThreadProcessId([FixtureDpi]::GetForegroundWindow(),[IntPtr]::Zero); $own=[FixtureDpi]::GetCurrentThreadId(); [FixtureDpi]::AttachThreadInput($own,$foreground,$true) | Out-Null; try { [FixtureDpi]::SetForegroundWindow($form.Handle) | Out-Null; $form.Activate(); $box.Focus() | Out-Null } finally { [FixtureDpi]::AttachThreadInput($own,$foreground,$false) | Out-Null }; $form.Refresh(); $point=$box.PointToScreen([Drawing.Point]::new(10,10)); [Console]::WriteLine((@{kind='ready';x=$point.X;y=$point.Y}|ConvertTo-Json -Compress)) })
[Windows.Forms.Application]::Run($form)
`;
  const child = spawn(join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { windowsHide: true, env: { ...process.env, ADA_FIXTURE_OUTPUT: file }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  const tools = new ScreenTools(join(__dirname, 'AdaScreen.exe'), new WindowsProcess(join(__dirname, 'AdaJob.exe'), 32_000_000));
  const signal = new AbortController().signal;
  const run = (name: string, args: Record<string, unknown>) => tools.execute(persistence, directory, 'fixture', randomUUID(), name, args, signal, async () => true);
  try {
    const point = await new Promise<{ x: number; y: number }>((resolve, reject) => {
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; for (const line of output.split('\n')) { try { const value = JSON.parse(line); if (value.kind === 'ready') resolve(value); } catch {} } });
      child.once('exit', () => reject(new Error('The disposable window closed before readiness.'))); child.once('error', reject);
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    const captured = await run('screen_observe', {}); assert.equal(captured.outcome, 'succeeded', JSON.stringify(captured.value));
    const first = captured.value as { observation: string; pid: number; title: string; bounds: { left: number; top: number }; image: { recordId: string } };
    // Never dispatch test input unless capture identifies the process created above.
    assert.equal(first.pid, child.pid); assert.equal(first.title, 'Ada disposable screen fixture');
    const capturedImage = await persistence.knowledge('inspect', first.image.recordId);
    assert.equal(capturedImage?.content.kind, 'asset');
    if (capturedImage?.content.kind === 'asset') {
      await mkdir('tmp/desktop', { recursive: true });
      await writeFile('tmp/desktop/screen-fixture.png', await new KnowledgeAssets(directory, persistence).read(capturedImage.content.hash, capturedImage.content.bytes));
    }
    const clicked = await run('screen_act', { observation: first.observation, action: 'click', x: point.x-first.bounds.left, y: point.y-first.bounds.top });
    assert.equal(clicked.outcome, 'succeeded', JSON.stringify(clicked.value));
    await assert.rejects(run('screen_act', { observation: first.observation, action: 'click', x: 1, y: 1 }), /Observe/);
    const next = await run('screen_observe', {}); assert.equal(next.outcome, 'succeeded', JSON.stringify(next.value));
    const second = next.value as typeof first; assert.equal(second.pid, child.pid);
    const typed = await run('screen_act', { observation: second.observation, action: 'type', text: 'Ada café' });
    assert.equal(typed.outcome, 'succeeded', JSON.stringify(typed.value));
    const deadline = Date.now()+2000; let text = '';
    while (text !== 'Ada café' && Date.now()<deadline) { text = await readFile(file, 'utf8').catch(() => ''); await new Promise(resolve => setTimeout(resolve, 20)); }
    assert.equal(text, 'Ada café');
    const record = await persistence.knowledge('inspect', first.image.recordId); assert.equal(record?.kind, 'asset');
    const final = await run('screen_observe', {}); const last = final.value as typeof first;
    const lastImage = await persistence.knowledge('inspect', last.image.recordId);
    const lastSource = await persistence.knowledge('inspect', lastImage!.links[0]!.recordId);
    assert.equal(lastSource?.content.kind, 'source');
    const nativeObservation = JSON.parse(lastSource!.content.kind === 'source' ? lastSource!.content.text : '{}');
    for (const alteration of [{ pid: 0 }, { dpi: nativeObservation.dpi+1 }, { focusedControl: '0' }, { observedAt: '2000-01-01T00:00:00Z' }]) {
      const rejected = await new WindowsProcess(join(__dirname, 'AdaJob.exe')).run({ attempt: randomUUID(), executable: join(__dirname, 'AdaScreen.exe'), arguments: [], cwd: __dirname,
        input: Buffer.from(JSON.stringify({ action: 'type', text: 'must not type', observation: { ...nativeObservation, ...alteration } })) }, signal, async () => true);
      assert.equal(rejected.exitCode, 1); assert.equal(JSON.parse(rejected.stdout).effectMayHaveOccurred, false);
    }
    assert.equal(await readFile(file, 'utf8'), 'Ada café');
    tools.retainOnly(new Set()); await assert.rejects(run('screen_act', { observation: last.observation, action: 'type', text: 'after stop' }), /Observe/);
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await exited; }
    await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada screen '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});


