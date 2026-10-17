import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
if (!process.env.ADA_CHECK_DESKTOP?.startsWith('AdaCheck_')) throw new Error('Use node scripts/native-background-check.mjs scripts/test-screen-action-native.mjs');
await mkdir('artifacts', { recursive: true });
const run = promisify(execFile), executable = resolve('artifacts/ScreenActionNative.exe');
await run(join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/platform:x64', '/target:exe', '/reference:System.Windows.Forms.dll', '/reference:System.Drawing.dll',
  `/out:${executable}`, resolve('tests/fixtures/screen-action-native.cs')], { windowsHide: true });
const result = await run(executable, [resolve('dist/server/AdaScreen.exe')], { windowsHide: true, timeout: 10000 });
process.stdout.write(result.stdout);
// A deliberately impossible identity must fail before production pixel capture.
const refusal = await new Promise((done, reject) => {
  const child = spawn(resolve('dist/server/AdaScreen.exe'), [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', data => { output += data; }); child.once('error', reject);
  child.once('exit', code => done({ code, value: JSON.parse(output) }));
  child.stdin.end(JSON.stringify({ action: 'observe', target: 'foreground', mode: 'passive', afterInput: { window: '0', pid: 0, processStartedAt: 'impossible' } }));
});
assert.equal(refusal.code, 1); assert.equal(refusal.value.effectMayHaveOccurred, false); assert.equal(refusal.value.png, undefined);
console.log('Production helper refused mismatched post-input capture before returning any pixels.');
