import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { screenModifiers, screenNavigationKeys } from '../apps/server/src/work/screen-keys.ts';

test('native activation waits for an asynchronous foreground transition and bounds a true refusal without input', () => {
  const script = `
$ErrorActionPreference = 'Stop'
$type = [Reflection.Assembly]::LoadFrom([Console]::In.ReadToEnd()).GetType('AdaScreen', $true)
$method = $type.GetMethod('AwaitForeground', [Reflection.BindingFlags]'Static,NonPublic')
$script:checks = 0
$ready = [Func[bool]] { $script:checks++; return $script:checks -ge 4 }
$settled = $method.Invoke($null,[object[]]@($ready,1000))
$never = [Func[bool]] { return $false }
$clock = [Diagnostics.Stopwatch]::StartNew()
$refused = $method.Invoke($null,[object[]]@($never,40))
@{settled=$settled;checks=$script:checks;refused=$refused;elapsed=$clock.ElapsedMilliseconds} | ConvertTo-Json -Compress
`;
  const result = JSON.parse(execFileSync(join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { input: resolve('dist/server/AdaScreen.exe'), encoding: 'utf8', windowsHide: true, timeout: 10000 }));
  assert.equal(result.settled, true); assert.ok(result.checks >= 4);
  assert.equal(result.refused, false); assert.ok(result.elapsed >= 40 && result.elapsed < 1000);
});

test('native passive target selection never requests activation, including a background second-monitor window', () => {
  const script = `
$ErrorActionPreference = 'Stop'
$type = [Reflection.Assembly]::LoadFrom([Console]::In.ReadToEnd()).GetType('AdaScreen', $true)
$method = $type.GetMethod('SelectionRequiresFocus', [Reflection.BindingFlags]'Static,NonPublic')
$results = @()
foreach ($case in @(@('passive',$true),@('passive',$false),@('interactive',$true),@('interactive',$false),@('invalid',$false))) {
  try { $results += @{focusRequested=$method.Invoke($null,[object[]]@($case[0],$case[1]));deferred=$false} }
  catch { $results += @{focusRequested=$false;deferred=$true} }
}
$results | ConvertTo-Json -Compress
`;
  const result = JSON.parse(execFileSync(join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      input: resolve('dist/server/AdaScreen.exe'), encoding: 'utf8', windowsHide: true, timeout: 10000,
    }));
  assert.deepEqual(result, [
    { focusRequested: false, deferred: false }, { focusRequested: false, deferred: true },
    { focusRequested: false, deferred: false }, { focusRequested: true, deferred: false },
    { focusRequested: false, deferred: true },
  ]);
});

test('native key codes and chord release order match the offered schema without sending input', () => {
  const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$type = [Reflection.Assembly]::LoadFrom($request.assembly).GetType('AdaScreen', $true)
$flags = [Reflection.BindingFlags]'Static,NonPublic'
$keyMethod = $type.GetMethod('KeyCode', $flags)
$keys = @($request.keys | ForEach-Object { @{name=[string]$_;code=[int]$keyMethod.Invoke($null,[object[]]@([string]$_))} })
$modifierMethod = $type.GetMethod('Modifiers', $flags)
$arguments = [object[]]::new(2)
$arguments[0] = [string[]]$request.modifiers
$arguments[1] = $false
$down = @($modifierMethod.Invoke($null,$arguments) | ForEach-Object { @{key=[int]$_.value.keyboard.key;flags=[int]$_.value.keyboard.flags} })
$arguments[1] = $true
$up = @($modifierMethod.Invoke($null,$arguments) | ForEach-Object { @{key=[int]$_.value.keyboard.key;flags=[int]$_.value.keyboard.flags} })
$invalidRejected = $false
try { $keyMethod.Invoke($null,[object[]]@('unavailable')) | Out-Null } catch { $invalidRejected = $true }
@{keys=$keys;down=$down;up=$up;invalidRejected=$invalidRejected} | ConvertTo-Json -Depth 8 -Compress
`;
  const result = JSON.parse(execFileSync(join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      input: JSON.stringify({ assembly: resolve('dist/server/AdaScreen.exe'), keys: screenNavigationKeys, modifiers: screenModifiers }),
      encoding: 'utf8', windowsHide: true, timeout: 10000,
    })) as { keys: { name: string; code: number }[]; down: { key: number; flags: number }[]; up: { key: number; flags: number }[]; invalidRejected: boolean };
  assert.deepEqual(result.keys.map(key => key.name), screenNavigationKeys);
  assert.ok(result.keys.every(key => Number.isInteger(key.code) && key.code > 0));
  const code = (name: string) => result.keys.find(key => key.name === name)?.code;
  assert.equal(code('A'), 0x41); assert.equal(code('F24'), 0x87); assert.equal(code('Numpad0'), 0x60);
  assert.deepEqual(result.down, [{ key: 0x11, flags: 0 }, { key: 0x10, flags: 0 }, { key: 0x12, flags: 0 }, { key: 0x5B, flags: 0 }]);
  assert.deepEqual(result.up, [{ key: 0x5B, flags: 2 }, { key: 0x12, flags: 2 }, { key: 0x10, flags: 2 }, { key: 0x11, flags: 2 }]);
  assert.equal(result.invalidRejected, true);
});


test('native pointer scope admits same-process owned popups inside the existing coordinate boundary', () => {
  const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$type = [Reflection.Assembly]::LoadFrom([Console]::In.ReadToEnd()).GetType('AdaScreen', $true)
$flags = [Reflection.BindingFlags]'Static,NonPublic'
$observation = [Activator]::CreateInstance($type.GetNestedType('Observation'))
$observation.window = '100'; $observation.pid = 44
$method = $type.GetMethod('IsObservedPointerTarget', $flags)
$cases = @(@(100,100,44),@(200,100,44),@(200,100,45),@(200,300,44),@(0,0,44))
@($cases | ForEach-Object { $case=$_; $method.Invoke($null,[object[]]@([IntPtr]::new($case[0]),[IntPtr]::new($case[1]),[uint32]$case[2],$observation)) }) | ConvertTo-Json -Compress
`;
  const result = JSON.parse(execFileSync(join(process.env.SystemRoot!, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
      input: resolve('dist/server/AdaScreen.exe'), encoding: 'utf8', windowsHide: true, timeout: 10000,
    }));
  assert.deepEqual(result, [true, true, false, false, false]);
});
