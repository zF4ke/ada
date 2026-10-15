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
import { unexpectedFixtureKeys } from './fixtures/screen-interference.ts';

test('Windows screen capture, coordinate click, Unicode typing, and consumed-observation rejection use a disposable target', { timeout: 30000, skip: process.env.ADA_NATIVE_SCREEN_TEST !== '1' ? 'Interactive qualification requires ADA_NATIVE_SCREEN_TEST=1 and an idle desktop.' : false }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada screen ')), persistence = new Persistence(join(directory, 'ada.sqlite')); await persistence.ready;
  const file = join(directory, 'typed.txt'), events = join(directory, 'events.jsonl');
  const script = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type 'using System; using System.Runtime.InteropServices; public class FixtureDpi { [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr p); [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr w, IntPtr p); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr w); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr w,int command); }'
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
$box.AccessibleName = 'Fixture text editor'
$box.Add_KeyDown({ param($sender,$event) [IO.File]::AppendAllText($env:ADA_FIXTURE_EVENTS,(@{kind='keyDown';key=$event.KeyCode.ToString();control=$event.Control;shift=$event.Shift;alt=$event.Alt;selection=$box.SelectionLength}|ConvertTo-Json -Compress)+[Environment]::NewLine) })
# Define the fixture's shortcut explicitly. Legacy .NET Framework single-line Edit controls can ignore Ctrl+A.
$box.Add_KeyDown({ param($sender,$event) if ($event.Control -and $event.KeyCode -eq [Windows.Forms.Keys]::A) { $box.SelectAll(); $event.Handled=$true } })
$box.Add_KeyUp({ param($sender,$event) [IO.File]::AppendAllText($env:ADA_FIXTURE_EVENTS,(@{kind='keyUp';key=$event.KeyCode.ToString();control=$event.Control;selection=$box.SelectionLength}|ConvertTo-Json -Compress)+[Environment]::NewLine) })
$box.Add_KeyPress({ param($sender,$event) [IO.File]::AppendAllText($env:ADA_FIXTURE_EVENTS,(@{kind='keyPress';code=[int]$event.KeyChar;selection=$box.SelectionLength}|ConvertTo-Json -Compress)+[Environment]::NewLine) })
$box.Add_Enter({ [IO.File]::AppendAllText($env:ADA_FIXTURE_EVENTS,(@{kind='editorEnter';selection=$box.SelectionLength}|ConvertTo-Json -Compress)+[Environment]::NewLine) })
$box.Add_Leave({ [IO.File]::AppendAllText($env:ADA_FIXTURE_EVENTS,(@{kind='editorLeave';selection=$box.SelectionLength}|ConvertTo-Json -Compress)+[Environment]::NewLine) })

$form.Add_MouseDown({ param($sender,$event) [IO.File]::AppendAllText($env:ADA_FIXTURE_EVENTS,(@{kind='down';button=$event.Button.ToString();x=$event.X;y=$event.Y}|ConvertTo-Json -Compress)+[Environment]::NewLine) })
$form.Add_MouseUp({ param($sender,$event) [IO.File]::AppendAllText($env:ADA_FIXTURE_EVENTS,(@{kind='up';button=$event.Button.ToString();x=$event.X;y=$event.Y}|ConvertTo-Json -Compress)+[Environment]::NewLine) })
$form.Add_MouseDoubleClick({ param($sender,$event) [IO.File]::AppendAllText($env:ADA_FIXTURE_EVENTS,(@{kind='double';button=$event.Button.ToString()}|ConvertTo-Json -Compress)+[Environment]::NewLine) })
$form.Add_Shown({ [FixtureDpi]::ShowWindow($form.Handle,5) | Out-Null; [FixtureDpi]::SetForegroundWindow($form.Handle) | Out-Null; $form.Refresh(); $point=$box.PointToScreen([Drawing.Point]::new(10,10)); [Console]::WriteLine((@{kind='ready';x=$point.X;y=$point.Y}|ConvertTo-Json -Compress)) })
[Windows.Forms.Application]::Run($form)
`;
  const child = spawn(join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { windowsHide: true, env: { ...process.env, ADA_FIXTURE_OUTPUT: file, ADA_FIXTURE_EVENTS: events }, stdio: ['ignore', 'pipe', 'pipe'] });
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  const tools = new ScreenTools(join(__dirname, 'AdaScreen.exe'), new WindowsProcess(join(__dirname, 'AdaJob.exe'), 32_000_000));
  const signal = new AbortController().signal;
  let expectSelectAll = false;
  class ConcurrentFixtureInput extends Error {}
  const checkInput = async () => {
    const recorded = (await readFile(events, 'utf8').catch(() => '')).split('\n').filter(Boolean).flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
    if (unexpectedFixtureKeys(recorded, expectSelectAll).length) throw new ConcurrentFixtureInput('Concurrent ordinary keyboard input reached the fixture. Native qualification aborted; this is not evidence of an adapter failure.');
  };
  const run = async (name: string, args: Record<string, unknown>) => {
    await checkInput();
    const result = await tools.execute(persistence, directory, 'fixture', randomUUID(), name, name === 'screen_observe' ? { ...args, mode: 'interactive' } : args, signal, async () => true);
    await checkInput();
    return result;
  };
  try {
    const point = await new Promise<{ x: number; y: number }>((resolve, reject) => {
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; for (const line of output.split('\n')) { try { const value = JSON.parse(line); if (value.kind === 'ready') resolve(value); } catch {} } });
      child.once('exit', () => reject(new Error('The disposable window closed before readiness.'))); child.once('error', reject);
    });
    await new Promise(resolve => setTimeout(resolve, 50));
    const initialInventory = await run('screen_windows', {});
    const initialWindows = initialInventory.value as { windows: { id: string; pid: number; title: string }[] };
    const initialTarget = initialWindows.windows.find(window => window.pid === child.pid && window.title === 'Ada disposable screen fixture');
    assert.ok(initialTarget, 'Observe only the exact disposable fixture');
    const captured = await run('screen_observe', { target: 'window', windowId: initialTarget.id }); assert.equal(captured.outcome, 'succeeded', JSON.stringify(captured.value));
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
    const inventory = await run('screen_windows', {});
    assert.ok(inventory.value && typeof inventory.value === 'object' && 'windows' in inventory.value && Array.isArray(inventory.value.windows));
    const target = inventory.value.windows.filter(window => window.pid === child.pid && window.title === 'Ada disposable screen fixture');
    assert.equal(target.length, 1, 'Select the returned fixture identity, never another process');
    const observed = await run('screen_observe', { target: 'window', windowId: target[0].id, includeAccessibility: true });
    assert.equal(observed.outcome, 'succeeded', JSON.stringify(observed.value));
    const semantic = observed.value as typeof first & { accessibility?: { status: string; controls?: { name: string; focused: boolean }[] } };
    assert.equal(semantic.pid, child.pid);
    assert.equal(semantic.accessibility?.status, 'available');
    assert.ok(semantic.accessibility?.controls?.some(control => control.name === 'Fixture text editor'));
    expectSelectAll = true;
    const chord = await run('screen_act', { observation: semantic.observation, action: 'key', key: 'A', modifiers: ['Control'] });
    assert.equal(chord.outcome, 'succeeded', JSON.stringify(chord.value));
    const selectedText = await run('screen_observe', { target: 'window', windowId: target[0].id });
    assert.equal(selectedText.outcome, 'succeeded', JSON.stringify(selectedText.value));
    const selectedCapture = selectedText.value as typeof first; assert.equal(selectedCapture.pid, child.pid);
    const replacement = await run('screen_act', { observation: selectedCapture.observation, action: 'type', text: 'Replaced' });
    assert.equal(replacement.outcome, 'succeeded', JSON.stringify(replacement.value));
    const replacedDeadline = Date.now()+2000;
    while (await readFile(file, 'utf8') !== 'Replaced' && Date.now()<replacedDeadline) await new Promise(resolve => setTimeout(resolve, 20));
    await checkInput();
    assert.equal(await readFile(file, 'utf8'), 'Replaced', 'Ctrl+A selected actual editor text');
    const input = async (args: Record<string, unknown>) => {
      const capture = await run('screen_observe', { target: 'window', windowId: target[0].id });
      assert.equal(capture.outcome, 'succeeded', JSON.stringify(capture.value));
      const current = capture.value as typeof first; assert.equal(current.pid, child.pid);
      const result = await run('screen_act', { observation: current.observation, ...args }); assert.equal(result.outcome, 'succeeded', JSON.stringify(result.value));
    };
    // Blank form coordinates avoid the textbox context menu and all owner windows.
    await input({ action: 'click', x: 250, y: 140, button: 'right' });
    await input({ action: 'click', x: 250, y: 140, button: 'middle' });
    await input({ action: 'click', x: 250, y: 140, clickCount: 2 });
    await input({ action: 'move', x: 50, y: 140 });
    await input({ action: 'drag', x: 50, y: 140, toX: 180, toY: 140 });
    const eventDeadline = Date.now()+2000; let recorded: { kind: string; button: string; x?: number }[] = [];
    while (Date.now()<eventDeadline) {
      recorded = (await readFile(events, 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      if (recorded.some(event => event.kind === 'up' && event.button === 'Left' && (event.x ?? 0)>150)) break;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.ok(recorded.some(event => event.kind === 'down' && event.button === 'Right'));
    assert.ok(recorded.some(event => event.kind === 'down' && event.button === 'Middle'));
    assert.ok(recorded.some(event => event.kind === 'double' && event.button === 'Left'));
    assert.ok(recorded.some(event => event.kind === 'down' && event.button === 'Left' && (event.x ?? 500)<80));
    assert.ok(recorded.some(event => event.kind === 'up' && event.button === 'Left' && (event.x ?? 0)>150));
    tools.retainOnly(new Set()); await assert.rejects(run('screen_act', { observation: last.observation, action: 'type', text: 'after stop' }), /Observe/);
  } catch (error) {
    if (error instanceof ConcurrentFixtureInput) { t.diagnostic(error.message); t.skip(error.message); }
    else {
      try { await checkInput(); } catch (interference) {
        if (interference instanceof ConcurrentFixtureInput) { t.diagnostic(interference.message); t.skip(interference.message); return; }
        throw interference;
      }
      throw error;
    }
  } finally {
    if (child.exitCode === null && child.signalCode === null) { child.kill(); await exited; }
    await mkdir('artifacts', { recursive: true });
    await writeFile('artifacts/oct15-rich-screen-key-events.jsonl', await readFile(events).catch(() => Buffer.from('')));
    await persistence.close(); assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada screen '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});


