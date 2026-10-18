import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildNative } from './build-native.mjs';

if (!process.env.ADA_CHECK_DESKTOP?.startsWith('AdaCheck_')) {
  throw new Error('Use node scripts/native-background-check.mjs scripts/test-screen-brief-native.mjs');
}
const run = promisify(execFile);
await buildNative();
await mkdir('artifacts', { recursive: true });
const compiler = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const sources = ['AdaScreen', 'AdaScreenInput', 'AdaScreenKeys', 'AdaScreenWindows', 'AdaScreenAccessibility', 'AdaScreenBrief', 'AdaScreenBriefPolicy', 'AdaScreenBriefMonitor', 'AdaControlIndicator', 'AdaControlAppearance'];
const executable = resolve('artifacts/ScreenBriefNative.exe');
await run(compiler, ['/nologo', '/platform:x64', '/nowarn:0649', '/main:BriefNativeTests', '/target:exe', '/reference:System.Web.Extensions.dll', '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll',
  ...['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase'].map(name => `/reference:${join(compiler, '..', 'WPF', `${name}.dll`)}`),
  `/out:${executable}`, ...sources.map(name => resolve(`apps/server/native/${name}.cs`)), resolve('tests/fixtures/screen-brief-native.cs')], { windowsHide: true });
process.stdout.write((await run(executable, [], { windowsHide: true, timeout: 10000 })).stdout);

// Exercise the production JSON entry point only with requests refused before hooks/focus/input.
const marker = resolve('artifacts/brief-cancelled.marker');
await writeFile(marker, 'cancelled');
try {
  for (const request of [
    { action: 'type', text: 'a'.repeat(257) },
    { action: 'observe', cancelFile: marker },
    { action: 'key', key: 'A', cancelFile: 'relative-marker' },
    { action: 'observe', target: 'window' },
    { action: 'invalid' },
  ]) {
    const result = await new Promise((done, reject) => {
      const child = execFile(resolve('dist/server/AdaScreen.exe'), [], { windowsHide: true, timeout: 5000 }, (error, stdout) => {
        if (error?.code !== 1) return reject(error ?? new Error('Invalid brief request unexpectedly succeeded.'));
        try { done(JSON.parse(stdout)); } catch (parseError) { reject(parseError); }
      });
      child.stdin.end(JSON.stringify({ ...request, mode: 'brief' }));
    });
    assert.equal(result.effectMayHaveOccurred, false);
    assert.equal(result.focusMayHaveChanged, false);
    assert.equal(result.interaction.mode, 'brief');
    assert.equal(result.interaction.restoration.status, 'not-started');
    assert.equal(result.png, undefined);
  }
} finally { await unlink(marker); }

const brief = await readFile('apps/server/native/AdaScreenBrief.cs', 'utf8');
const monitor = await readFile('apps/server/native/AdaScreenBriefMonitor.cs', 'utf8');
const windows = await readFile('apps/server/native/AdaScreenWindows.cs', 'utf8');
assert.doesNotMatch(brief, /SetCursorPos|AccessibilityFocus|SetLastInputInfo/);
assert.match(brief, /Brief = null;[\s\S]*?context\.Monitor\.Dispose\(\)/);
assert.match(monitor, /clock\.ElapsedMilliseconds < 4000/);
assert.match(monitor, /thread\.Join\(200\)/);
assert.match(monitor, /UnhookWindowsHookEx\(mouse\)/);
assert.match(monitor, /UnhookWindowsHookEx\(keyboard\)/);
assert.match(brief, /IsBackground = true, Name = "Ada bounded activation"/);
assert.match(brief, /context\.ActivationPending\)[\s\S]*?reason = "activation-timeout"/);
assert.match(windows, /PeekActivationMessage[\s\S]*?AttachThreadInput\(own, foregroundThread, true\)/);
assert.match(windows, /targetAttached[\s\S]*?AttachThreadInput\(own, targetThread, false\)/);
console.log('Passed 5 production refusal protocols and static brief lifecycle guards. Run the separate explicit live qualifier for input-desktop measurements.');
